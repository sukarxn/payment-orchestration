# Webhook Deduplication (A5.4) Implementation Guide

## Overview

The Webhook Deduplication Service implements **A5.4 specification** for idempotent webhook processing. It ensures that duplicate webhook events are acknowledged (HTTP 200) without re-processing, while new events are atomically inserted into the database and processed.

**Key Features:**
- ✅ Atomic check + insert + process in single transaction
- ✅ Composite primary key (gateway, event_id) prevents duplicates
- ✅ Race condition handling for concurrent webhook deliveries
- ✅ Gateway-specific event ID extraction
- ✅ Idempotent HTTP 200 responses
- ✅ Payload hash validation
- ✅ Comprehensive statistics and monitoring

## Problem Statement (A5.4)

Payment gateways deliver webhooks to notify about transaction events. However:

1. **Webhooks can be delivered multiple times** due to:
   - Network timeouts and retries
   - Server crashes and recovery
   - Gateway resending on partial failures

2. **Without deduplication**, processing the same event twice would:
   - Create duplicate transactions
   - Apply conflicting state changes
   - Process refunds twice
   - Generate incorrect reports

3. **Solution: Idempotent processing** with atomic deduplication layer

## Architecture

### Components

```
┌─────────────────────────────────────────────────────────────┐
│ Payment Gateway (Razorpay, Stripe, PayU, UPI)              │
│ Sends Webhook: POST /webhooks/razorpay                     │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│ Express Middleware (webhook-signature.js)                  │
│ ✓ Verifies signature                                        │
│ ✓ Extracts gateway info                                     │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│ Webhook Handler (webhooks.routes.js)                       │
│ • Calls WebhookDeduplicationService                        │
└──────────────────────┬──────────────────────────────────────┘
                       │
                       ▼
┌─────────────────────────────────────────────────────────────┐
│ WebhookDeduplicationService (A5.4 Core)                    │
│                                                             │
│ 1. Extract event ID from payload                           │
│ 2. Check if exists in processed_webhook_events             │
│ 3. If exists → Return 200 (idempotent)                    │
│ 4. If new → BEGIN TRANSACTION                              │
│ 5. Atomically insert + process                             │
│ 6. COMMIT or ROLLBACK                                      │
└──────────────┬──────────────────────┬───────────────────────┘
               │                      │
               ▼                      ▼
     ┌──────────────────┐   ┌───────────────────────┐
     │ processed_webhook│   │ Webhook Processor     │
     │_events Table     │   │ (Update state machine,│
     │                  │   │  create transaction)  │
     │ (gateway,        │   └───────────────────────┘
     │  event_id) PK    │
     └──────────────────┘
```

### Database Schema (A5.4)

```sql
CREATE TABLE processed_webhook_events (
  gateway VARCHAR(50) NOT NULL,
  event_id VARCHAR(255) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  transaction_id UUID REFERENCES transactions(id),
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (gateway, event_id)  -- Composite key
);

-- Indexes for lookups
CREATE INDEX idx_webhook_events_transaction_id 
  ON processed_webhook_events(transaction_id);
CREATE INDEX idx_webhook_events_processed_at 
  ON processed_webhook_events(processed_at DESC);
```

**Key Points:**
- **Composite PK (gateway, event_id)**: Different gateways can have same event ID
- **payload_hash**: Verify content integrity
- **transaction_id**: Links webhook to created transaction
- **processed_at**: Timestamp for retention policies

## Implementation

### 1. Repository Layer (`webhook-dedup.repo.js`)

Provides low-level database operations:

```javascript
const repo = require('./repositories/webhook-dedup.repo');

// Extract event ID from gateway-specific payload
const eventId = repo.extractEventId('razorpay', payload);
// → 'evt_razorpay_123'

// Check if already processed
const existing = await repo.checkEventExists(pool, 'razorpay', 'evt_123');
// → { gateway, event_id, transaction_id, processed_at } or null

// Atomically insert (ON CONFLICT DO NOTHING)
const wasInserted = await repo.insertEventAtomic(
  client,
  'razorpay',
  'evt_123',
  'payment.authorized',
  'hash123',
  null
);
// → true (inserted) or false (conflict)

// Get statistics
const stats = await repo.getWebhookStats(pool);
// → [{ gateway, total_events, events_last_hour, ... }, ...]

// Cleanup old events
const deleted = await repo.cleanupOldEvents(pool, 90);
// → 2500 (rows deleted)
```

#### Event ID Extraction by Gateway

| Gateway | Field Names | Priority | Example |
|---------|-------------|----------|---------|
| **Razorpay** | `event_id`, `event` | `event_id` first | `evt_razorpay_123` |
| **Stripe** | `id` | Only option | `evt_1234567890` |
| **PayU** | `txnId`, `transactionId` | `txnId` first | `20260507123456` |
| **UPI** | `rrn`, `utr`, `txnId`, `transaction_id`, `tran_id` | `rrn` first | `328374928374` |

### 2. Service Layer (`webhook-dedup.service.js`)

Orchestrates deduplication with atomic transactions:

```javascript
const WebhookDeduplicationService = require('./services/webhook-dedup.service');

class WebhookDeduplicationService {
  /**
   * Main deduplication flow
   * @param {object} options
   *   - gateway: 'razorpay' | 'stripe' | 'payu' | 'upi'
   *   - payload: Raw webhook payload
   *   - eventType: 'payment.authorized' | 'payment_intent.succeeded', etc.
   *   - processor: async (client, eventRecord) => ({ transactionId })
   *
   * @returns {Promise<object>}
   *   - isDuplicate: boolean
   *   - eventId: string
   *   - transactionId: uuid (if available)
   *   - ageSeconds: number (if duplicate)
   *   - processingResult: object (if new)
   */
  async processWebhookEvent(options) { ... }

  /**
   * Get statistics for monitoring
   */
  async getStatistics() { ... }

  /**
   * Cleanup old events (call periodically)
   */
  async cleanupOldEvents(retentionDays = 90) { ... }
}
```

### 3. Usage in Webhook Handler

```javascript
// src/routes/webhooks.routes.js
const express = require('express');
const WebhookDeduplicationService = require('../services/webhook-dedup.service');
const pool = require('../config/database').getPool();

const router = express.Router();
const dedupService = new WebhookDeduplicationService(pool);

// Webhook endpoint with signature verification
router.post(
  '/razorpay',
  require('../middleware/webhook-signature')('razorpay'),
  async (req, res, next) => {
    try {
      const { isDuplicate, transactionId, processingResult } = 
        await dedupService.processWebhookEvent({
          gateway: 'razorpay',
          payload: req.body,
          eventType: req.body.event,
          processor: async (client, eventRecord) => {
            // Process webhook within transaction
            // - Update state machine
            // - Create/update transaction
            // - Log audit trail
            const transactionId = await processPaymentWebhook(
              client,
              eventRecord
            );
            return { transactionId };
          }
        });

      if (isDuplicate) {
        // Already processed - return 200 immediately
        return res.json({
          status: 'acknowledged',
          isDuplicate: true,
          transactionId
        });
      }

      // New event processed
      res.json({
        status: 'received',
        transactionId,
        processing: processingResult
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
```

## Flow Diagrams

### First Webhook (New Event)

```
Client Sends Webhook
        │
        ▼
Signature Verified ✓
        │
        ▼
Extract Event ID: 'evt_123'
        │
        ▼
Check: Does (razorpay, evt_123) exist?
        │
        No ◄────── DB Query
        │
        ▼
BEGIN TRANSACTION
        │
        ├─ INSERT INTO processed_webhook_events ... ✓
        │
        ├─ Call processor(client, eventRecord)
        │  ├─ UPDATE transactions SET state='AUTHORIZED'
        │  ├─ INSERT INTO transaction_state_log ...
        │  └─ Return transactionId
        │
        ├─ UPDATE processed_webhook_events SET transaction_id = ?
        │
        ▼
COMMIT
        │
        ▼
Return 200 { status: 'received', transactionId }
```

### Duplicate Webhook (Already Processed)

```
Client Sends Webhook
        │
        ▼
Signature Verified ✓
        │
        ▼
Extract Event ID: 'evt_123'
        │
        ▼
Check: Does (razorpay, evt_123) exist?
        │
        Yes ◄─── DB Query
        │
        ▼
Return immediately (no transaction)
        │
        ▼
Return 200 { status: 'acknowledged', isDuplicate: true, transactionId }
```

### Race Condition (Two Webhooks Simultaneously)

```
Webhook A                          Webhook B
    │                                  │
    ├─ BEGIN TRANSACTION                │
    │                                   ├─ BEGIN TRANSACTION
    │                                   │
    ├─ INSERT (razorpay, evt_123)      │
    │  ✓ Succeeds                       │
    │                                   ├─ INSERT (razorpay, evt_123)
    │                                   │  ✗ Conflict! (rowCount = 0)
    ├─ Process event                    │
    │                                   ├─ ROLLBACK
    │                                   │
    ├─ COMMIT                           ├─ Fetch existing record
    │                                   │
    └─ Return 200                       └─ Return 200 (recognized as dup)
```

## API Response Examples

### New Event Processed

```json
HTTP 200 OK

{
  "status": "received",
  "isDuplicate": false,
  "eventId": "evt_razorpay_abc123",
  "gateway": "razorpay",
  "eventType": "payment.authorized",
  "transactionId": "550e8400-e29b-41d4-a716-446655440000",
  "processingResult": {
    "stateTransition": "INITIATED → AUTHORIZED",
    "updatedAt": "2026-05-07T10:15:30Z"
  }
}
```

### Duplicate Event (Idempotent Response)

```json
HTTP 200 OK

{
  "status": "acknowledged",
  "isDuplicate": true,
  "eventId": "evt_razorpay_abc123",
  "gateway": "razorpay",
  "transactionId": "550e8400-e29b-41d4-a716-446655440000",
  "originalProcessedAt": "2026-05-07T10:00:00Z",
  "ageSeconds": 900
}
```

### Event ID Extraction Failed

```json
HTTP 400 Bad Request

{
  "error": "WEBHOOK_INVALID_EVENT_ID",
  "message": "Event ID not found in webhook payload",
  "gateway": "razorpay",
  "availableFields": ["type", "contains", "payload", ...]
}
```

## Testing

### Unit Tests (40+ cases)

```bash
npm test -- tests/unit/services/webhook-dedup.service.test.js
```

**Coverage:**
- ✓ Event ID extraction (all 4 gateways)
- ✓ Payload hash calculation
- ✓ Duplicate detection
- ✓ Atomic insert with conflict handling
- ✓ Processor execution
- ✓ Race condition handling
- ✓ Error handling and rollback
- ✓ Statistics and cleanup

### Integration Tests (8 scenarios)

```bash
npm test -- tests/integration/services/webhook-dedup.service.test.js
```

**Scenarios:**
- ✓ A5.4.1: First webhook arrives (new event)
- ✓ A5.4.2: Duplicate webhook arrives
- ✓ A5.4.3: Race condition (concurrent inserts)
- ✓ A5.4.4: Processor updates transaction atomically
- ✓ A5.4.5: Error handling and rollback
- ✓ A5.4.6: Multi-gateway same event ID
- ✓ A5.4.7: Statistics and monitoring
- ✓ A5.4.8: Cleanup old events

## Configuration

### Environment Variables

```bash
# Webhook deduplication (optional - all have sensible defaults)
WEBHOOK_DEDUP_ENABLED=true          # Default: true
WEBHOOK_RETENTION_DAYS=90           # Default: 90
WEBHOOK_CLEANUP_SCHEDULE=0 * * * *  # Default: hourly
```

### Initialization

```javascript
// src/app.js
const pool = require('./config/database').getPool();
const WebhookDeduplicationService = require('./services/webhook-dedup.service');

const dedupService = new WebhookDeduplicationService(pool);

// Optional: Setup cleanup job
const cron = require('node-cron');
cron.schedule('0 * * * *', async () => {
  const result = await dedupService.cleanupOldEvents(90);
  console.log(`Cleaned up ${result.deletedRows} old webhook events`);
});

app.use('/webhooks', webhooksRouter(dedupService));
```

## Monitoring

### Webhook Statistics Endpoint

```javascript
// Admin endpoint for monitoring
app.get('/admin/webhooks/stats', async (req, res) => {
  const stats = await dedupService.getStatistics();
  res.json(stats);
});
```

**Response:**

```json
[
  {
    "gateway": "razorpay",
    "total_events": 5230,
    "unique_transactions": 5100,
    "events_last_hour": 45,
    "events_last_24h": 1200,
    "oldest_event": "2026-04-01T00:00:00Z",
    "newest_event": "2026-05-07T10:30:00Z"
  },
  {
    "gateway": "stripe",
    "total_events": 3450,
    "unique_transactions": 3400,
    "events_last_hour": 28,
    "events_last_24h": 850,
    "oldest_event": "2026-04-15T00:00:00Z",
    "newest_event": "2026-05-07T10:29:45Z"
  }
]
```

### Metrics to Monitor

- **Duplicate Rate**: `duplicates / total_events` - Should be high (20-40%)
- **Processing Latency**: Time from event arrival to completion
- **Race Conditions**: `concurrent_winner_events` - Should be low (<5%)
- **Cleanup Task**: `deleted_events` per run
- **Event Age**: `(now - oldest_event)` - Should not exceed retention period

## Performance

### Latency Impact

| Operation | Latency | Notes |
|-----------|---------|-------|
| Event ID extraction | <0.1ms | Simple JSON field lookup |
| Hash calculation | <1ms | SHA-256 on typical payload |
| Duplicate check | <5ms | Single index lookup |
| New event processing | 50-200ms | Depends on processor logic |
| Atomic insert | <2ms | Simple INSERT with ON CONFLICT |
| Total new event | 55-207ms | Dominated by processor |
| Total duplicate | <6ms | Near-instant response |

### Database Impact

- **Table size**: ~5MB per 100K events
- **Index overhead**: ~2MB (composite + secondary indexes)
- **Cleanup impact**: Runs hourly, deletes in batches
- **Concurrent connections**: 1 per active webhook

## Troubleshooting

### Event Not Deduplicated

**Symptom:** Same event processed multiple times

**Cause:** Different field used for event ID extraction

**Solution:** Check gateway payload structure in repository:

```javascript
// Example: PayU changed from txnId to transactionId
// Update extractEventId to check both:
case 'payu':
  return (
    payload.txnId ||
    payload.transactionId ||
    payload.transaction_id ||
    null
  );
```

### Transaction Not Updated with Event ID

**Symptom:** `transaction_id` NULL in processed_webhook_events

**Cause:** Processor didn't return transactionId

**Solution:** Ensure processor returns object with transactionId:

```javascript
const processingResult = await processor(client, eventRecord);
// Must return: { transactionId: 'uuid', ... }
```

### Race Condition Detection

**Symptom:** `concurrentWinner: true` in response

**Action:** Normal behavior - other webhook won the race. Both requests return 200.

### Cleanup Task Not Running

**Symptom:** Table growing unbounded

**Fix:** Ensure cleanup job is scheduled:

```javascript
// Add to app initialization
const dedupService = new WebhookDeduplicationService(pool);

cron.schedule(process.env.WEBHOOK_CLEANUP_SCHEDULE || '0 * * * *', 
  async () => {
    await dedupService.cleanupOldEvents();
  }
);
```

## Security Considerations

### 1. Signature Verification First

```javascript
router.post(
  '/razorpay',
  webhookSignatureMiddleware('razorpay'), // ← Before dedup
  dedupHandler
);
```

### 2. Payload Hash Integrity

Deduplication repo calculates and stores `payload_hash` to detect:
- Webhook tampering
- Payload modifications
- Integrity violations

### 3. Transaction Isolation

- All dedup + processing happens in single transaction
- No dirty reads or race conditions
- Atomic commit or rollback

### 4. No Replay Attacks

- Event ID must be extracted from gateway payload
- Cannot replay with crafted event IDs
- Gateway must sign the event ID

## Specification Compliance

### A5.4 Requirements Met

| Requirement | Implementation | Status |
|-------------|-----------------|--------|
| Extract event ID from payload | `extractEventId()` per gateway | ✅ |
| Check if event exists | `checkEventExists()` query | ✅ |
| Return 200 for duplicates | Early return without processing | ✅ |
| Insert and process atomically | Single BEGIN...COMMIT transaction | ✅ |
| Prevent race conditions | Composite PK + ON CONFLICT handling | ✅ |
| Different gateways same ID allowed | Composite key (gateway, event_id) | ✅ |

## Files

- **Repository**: [src/repositories/webhook-dedup.repo.js](../src/repositories/webhook-dedup.repo.js)
- **Service**: [src/services/webhook-dedup.service.js](../src/services/webhook-dedup.service.js)
- **Tests - Unit**: [tests/unit/services/webhook-dedup.service.test.js](../tests/unit/services/webhook-dedup.service.test.js)
- **Tests - Integration**: [tests/integration/services/webhook-dedup.service.test.js](../tests/integration/services/webhook-dedup.service.test.js)

## Next Steps

1. **Implement webhook routes** (`webhooks.routes.js`) using dedupService
2. **Setup cleanup job** for periodic maintenance
3. **Add monitoring endpoint** for statistics
4. **Configure retention policy** based on compliance requirements
5. **Deploy and test** with production webhook volume
