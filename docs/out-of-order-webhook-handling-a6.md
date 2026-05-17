# Out-of-Order Webhook Handling (A6) - Implementation Guide

## Overview

Handles race conditions where payment gateway webhooks arrive before the API response is sent to the client, creating a situation where the webhook processor cannot find the transaction in the database.

**Problem Scenario:**
```
Timeline:
T1: Client sends POST /payments
T2: Server begins processing payment
T3: Gateway immediately sends webhook (payment.authorized)
T4: Webhook arrives at webhook endpoint
T5: Webhook processor looks up transaction by gateway reference → NOT FOUND ❌
T6: Client receives API response with transaction ID
T7: But webhook event is lost/discarded
Result: Transaction created but webhook events ignored
```

**Solution:**
Queue the webhook when transaction is not found, then replay it when transaction is actually created via the API.

## Architecture

### Components

```
webhook-queue.service.js (400+ lines)
├── Queue webhooks when transaction not found
├── Retrieve queued webhooks for a gateway reference
├── Replay webhooks through event processor
├── Track retry attempts and status
├── Cleanup expired webhooks
└── Provide statistics and monitoring

migration: 013_create_webhook_queue.sql
├── webhook_queue table with composite keys
├── Status tracking (QUEUED, PROCESSING, PROCESSED, FAILED, EXPIRED)
├── Attempt counting for retries
├── 5-minute TTL for cleanup
└── Indexed for efficient lookups

webhooks.routes.js (UPDATED)
├── Catches WEBHOOK_TRANSACTION_NOT_FOUND errors
├── Queues webhook instead of returning error
├── Still returns 200 OK to gateway (idempotent)
└── Logs for audit trail
```

### State Machine

```
webhook_queue.status transitions:

┌─────────┐
│ QUEUED  │  ← Initial state when webhook arrives before transaction
└────┬────┘
     │ (replayWebhook called)
     ↓
┌────────────┐
│ PROCESSING │  ← Being replayed through event processor
└────┬───────┘
     │
     ├─→ Success ──→ ┌───────────┐
     │              │ PROCESSED │  ← Final: successfully applied
     │              └───────────┘
     │
     └─→ Error (attempt < max) ──→ ┌─────────┐
                                   │ QUEUED  │  ← Retry next cycle
                                   └─────────┘
         Error (attempt >= max) ──→ ┌────────┐
                                   │ FAILED │  ← Exhausted retries
                                   └────────┘

Cleanup job:
    QUEUED/PROCESSING + expires_at < NOW ──→ DELETE
```

### Database Schema

```sql
CREATE TABLE webhook_queue (
  id UUID PRIMARY KEY,
  
  -- Identification
  gateway VARCHAR(50),          -- razorpay, stripe, payu, upi
  event_id VARCHAR(255),        -- Unique per gateway
  event_type VARCHAR(100),      -- payment.authorized, etc
  payload JSONB,                -- Full webhook payload
  
  -- Status tracking
  status VARCHAR(20),           -- QUEUED, PROCESSING, PROCESSED, FAILED, EXPIRED
  attempt_count INTEGER,        -- Retry counter
  max_attempts INTEGER = 3,     -- Don't retry forever
  
  -- Error tracking
  last_error_code VARCHAR(50),  -- Last error code
  last_error_message TEXT,      -- Last error message
  
  -- Processing results
  gateway_reference VARCHAR(255),      -- Payment ID (matched to transaction)
  processed_transaction_id UUID,       -- Transaction ID after replay
  
  -- Timing
  created_at TIMESTAMP,         -- When webhook first arrived
  updated_at TIMESTAMP,         -- Last status update
  processed_at TIMESTAMP,       -- When finally processed
  expires_at TIMESTAMP,         -- TTL (default 5 minutes)
  
  CONSTRAINT unique_event UNIQUE (gateway, event_id)
);

Indexes:
- (processed_transaction_id) WHERE status = 'QUEUED'
  └─ Find queued webhooks for a transaction
- (gateway, gateway_reference) WHERE status = 'QUEUED'
  └─ Find by payment ID
- (expires_at) WHERE status IN ('QUEUED', 'PROCESSING')
  └─ Find for cleanup
- (status, created_at DESC)
  └─ Monitoring and statistics
```

## Implementation Details

### 1. Webhook Arrival Flow (Out-of-Order Case)

```javascript
// In webhooks.routes.js
const createWebhookProcessor = (gateway) => {
  return async (client, eventRecord) => {
    try {
      // Try normal processing
      return await webhookEventProcessor.processWebhookEvent(client, {
        gateway,
        eventType,
        payload,
        eventId
      });
    } catch (error) {
      // Transaction doesn't exist yet
      if (error.code === 'WEBHOOK_TRANSACTION_NOT_FOUND') {
        // Queue for later replay instead of failing
        const queued = await queueService.queueWebhook({
          gateway,
          eventId,
          eventType,
          payload
        });
        
        return {
          queued: true,
          queuedId: queued.id,
          reason: 'Transaction not yet created'
        };
      }
      throw error;
    }
  };
};

// Response to gateway: 200 OK (webhook endpoint always returns 200)
res.status(200).json({
  status: 'acknowledged',
  isDuplicate: false,
  queued: true,           // ← Indicates webhook was queued
  eventId: result.eventId,
  processingDetails: {
    queued: true,
    reason: 'Transaction not yet created'
  }
});
```

### 2. Transaction Creation Flow

After transaction is created via API (POST /payments):

```javascript
// Somewhere in payment creation (payments.routes.js)
const transaction = await Transaction.create(pool, {
  merchantId,
  amountPaise,
  currency,
  gatewayReference,  // ← Payment ID from gateway
  ...
});

// Check for any queued webhooks for this transaction
const replayResult = await queueService.replayWebhooksForTransaction({
  gateway: selectedGateway,
  gatewayReference: transaction.gatewayReference,
  
  // Event processor that uses the transaction's database client
  eventProcessor: async (client, options) => {
    return await webhookEventProcessor.processWebhookEvent(client, options);
  }
});

// Log results
console.log(`Replayed ${replayResult.succeeded} webhooks, ${replayResult.failed} failed`);
```

### 3. Webhook Replay (Service Layer)

```javascript
// WebhookQueueService.replayWebhooksForTransaction

async replayWebhooksForTransaction({ gateway, gatewayReference, eventProcessor }) {
  // Step 1: Get all queued webhooks for this gateway reference
  const queued = await this.getQueuedWebhooksForReference({
    gateway,
    gatewayReference  // ← Will match after transaction created
  });

  // Step 2: Replay each one
  const results = { replayed: 0, succeeded: 0, failed: 0, webhooks: [] };
  
  for (const webhook of queued) {
    try {
      // Mark as PROCESSING, increment attempt count
      await this.markProcessing(webhook.id);
      
      // Execute the event processor with webhook payload
      const result = await eventProcessor(client, {
        gateway: webhook.gateway,
        eventType: webhook.event_type,
        payload: webhook.payload,
        eventId: webhook.event_id
      });
      
      // Mark as PROCESSED with transaction ID
      await this.markProcessed(webhook.id, result.transactionId);
      results.succeeded++;
      
    } catch (error) {
      // Check if should retry or give up
      const updated = await this.markFailed(webhook.id, error);
      
      if (updated.status === 'QUEUED') {
        // Will retry next cycle
      } else if (updated.status === 'FAILED') {
        // Max retries exceeded, log for investigation
        logger.error({ webhook_id: webhook.id }, 'Webhook replay failed after max retries');
      }
      
      results.failed++;
    }
  }
  
  return results;
}
```

### 4. Retry Loop (Background Job)

```javascript
// Background job (runs every 30 seconds)
async function replayQueuedWebhooks() {
  // Find QUEUED webhooks (not currently being processed)
  const queued = await pool.query(`
    SELECT * FROM webhook_queue 
    WHERE status = 'QUEUED' 
      AND attempt_count < max_attempts
      AND expires_at > CURRENT_TIMESTAMP
    ORDER BY updated_at ASC
    LIMIT 10
  `);
  
  for (const record of queued.rows) {
    try {
      await queueService.replayWebhook(record.id, eventProcessor);
    } catch (error) {
      // Already marked as failed by replayWebhook
      logger.warn({ webhook_id: record.id }, 'Replay failed');
    }
  }
  
  // Cleanup expired webhooks
  await queueService.cleanupExpiredWebhooks();
}

// Schedule every 30 seconds
setInterval(replayQueuedWebhooks, 30 * 1000);
```

## Error Handling

### Errors That Trigger Queueing

✅ Only `WEBHOOK_TRANSACTION_NOT_FOUND` triggers queueing:
```javascript
if (error.code === 'WEBHOOK_TRANSACTION_NOT_FOUND') {
  // Queue for replay
}
```

### Errors That Fail Immediately (Not Retried)

❌ These are permanent errors, don't queue:
- `WEBHOOK_AMOUNT_MISMATCH` - Fraud detection (don't retry)
- `WEBHOOK_INVALID_SIGNATURE` - Security issue (don't queue)
- `WEBHOOK_AMOUNT_MISMATCH` - Amount mismatch won't resolve by waiting

### Retry Policy

- **Max attempts**: 3 (configurable in schema)
- **Retry interval**: 30 seconds (background job frequency)
- **TTL**: 5 minutes (after which webhook is expired/deleted)
- **Total retry window**: 3 attempts × 30 seconds = ~90 seconds

If transaction hasn't been created in 5 minutes, something is seriously wrong. Clean up the webhook.

## API Responses

### Webhook Endpoint (Always 200)

```json
{
  "status": "acknowledged",
  "isDuplicate": false,
  "queued": true,
  "eventId": "evt_ABC123",
  "processingDetails": {
    "queued": true,
    "reason": "Transaction not yet created - webhook queued for replay"
  }
}
```

### Statistics Endpoint

```json
{
  "webhook_queue": {
    "total": 15,
    "by_status": {
      "queued": { "count": 3, "retried": 1, "avg_duration_seconds": 2.5 },
      "processing": { "count": 0 },
      "processed": { "count": 10, "avg_duration_seconds": 0.8 },
      "failed": { "count": 2 }
    },
    "last_update": "2024-01-15T10:30:45Z"
  }
}
```

## Monitoring

### Key Metrics

```javascript
// Monitor from stats endpoint
webhook_queue.total              // Total queued webhooks
webhook_queue.by_status.queued   // Currently waiting
webhook_queue.by_status.failed   // Permanent failures
webhook_queue.by_status.retried  // How many were retried

// Alert conditions
if (queued.count > 10) {
  alert("Many webhooks queued - transactions may not be created");
}

if (failed.count > 0) {
  alert("Webhooks permanently failed - check logs");
}

if (avg_duration_seconds > 5) {
  alert("Webhook processing is slow");
}
```

### Logging

All webhook queueing is logged with context:

```
INFO: Webhook queued due to transaction not found
  webhook_queue_id: 550e8400-e29b-41d4-a716-446655440000
  gateway: razorpay
  event_id: evt_ABC123
  status: QUEUED

INFO: Completed webhook replay for transaction
  gateway: razorpay
  gateway_reference: pay_HKD123456
  replayed: 2
  succeeded: 2
  failed: 0
```

## Testing

### Unit Tests (`webhook-queue.service.test.js`)

- ✅ Queue webhook on transaction not found
- ✅ Retrieve queued webhooks by reference
- ✅ Mark webhook as PROCESSING
- ✅ Mark webhook as PROCESSED with transaction ID
- ✅ Mark webhook as FAILED after max retries
- ✅ Replay webhook through event processor
- ✅ Handle replay errors
- ✅ Statistics collection
- ✅ Cleanup of expired webhooks

### Integration Tests (`webhook-queue.service.test.js`)

#### A6.1: Out-of-order webhook arrival
- Queue webhook when transaction not found
- Handle multiple webhooks for same transaction

#### A6.2: Webhook replay on transaction creation
- Replay queued webhook successfully
- Retry webhook on transient error
- Mark webhook as FAILED after max retries
- Replay all queued webhooks for transaction

#### A6.3: Cleanup and monitoring
- Clean up expired webhooks
- Collect accurate statistics

#### A6.4: Concurrent webhook handling
- Handle concurrent webhook queueing for same event
- Handle concurrent replay attempts safely

## Complete Flow Example

### Scenario: Razorpay Webhook Before Transaction Created

```
Time  Event                              Database State
────  ──────────────────────────────────  ──────────────────────
T0    POST /payments arrives
      Server: Processing payment

T1    Razorpay sends payment.authorized
      webhook immediately

T2    Webhook hits /webhooks/razorpay
      Signature: ✓ VERIFIED
      Dedup: ✓ NEW EVENT
      Processor: ✗ TRANSACTION NOT FOUND
      └─ Queue webhook
      └─ Response: 200 OK, queued=true     webhook_queue:
                                           - id: q1
                                           - status: QUEUED
                                           - gateway_reference: NULL

T3    Server finishes /payments
      Creates transaction in DB
      gatewayReference: pay_ABC123
      └─ Check for queued webhooks
      └─ Find q1 by gateway_reference
      └─ Replay q1
      └─ Apply state transition
      └─ Mark as PROCESSED            webhook_queue:
                                       - id: q1
                                       - status: PROCESSED
                                       - transaction_id: tx_xyz

T4    Client receives payment response
      Transaction ID: tx_xyz
      Status: CREATED
```

### Scenario: Retry After Transient Error

```
T1    Webhook arrives, transaction exists
      Processor: Tries to update state
      Error: Connection timeout (transient)
      └─ Mark as QUEUED (retry)
      └─ attempt_count: 1              webhook_queue:
                                       - attempt_count: 1
                                       - status: QUEUED
                                       - last_error: TIMEOUT

T2    Background job (30s later)
      Finds QUEUED webhooks
      Retries q1
      Success: ✓ State transition applied
      └─ Mark as PROCESSED            webhook_queue:
                                       - attempt_count: 2
                                       - status: PROCESSED
```

## Deployment

### Steps to Deploy

1. **Run migration**
   ```bash
   npm run migrate 013_create_webhook_queue.sql
   ```

2. **Deploy updated code**
   - `src/services/webhook-queue.service.js`
   - `src/routes/webhooks.routes.js`
   - Updated imports

3. **Start background replay job**
   ```javascript
   // In app initialization
   const queueService = new WebhookQueueService(pool);
   
   // Replay queued webhooks every 30 seconds
   setInterval(async () => {
     const queued = await pool.query(
       "SELECT * FROM webhook_queue WHERE status = 'QUEUED' LIMIT 10"
     );
     for (const record of queued.rows) {
       await queueService.replayWebhook(record.id, eventProcessor);
     }
     // Cleanup
     await queueService.cleanupExpiredWebhooks();
   }, 30 * 1000);
   ```

4. **Monitor initial behavior**
   - Check `/webhooks/stats` for queued count
   - Verify background job is replaying webhooks
   - Check logs for any permanent failures

## Performance Characteristics

### Query Performance

- **Queue webhook**: 1 INSERT + conflict resolution = O(1)
- **Get queued webhooks**: 1 SELECT with index = O(n) where n = queued for this reference
- **Replay webhook**: 3-5 queries (mark processing, get record, update state, mark processed)
- **Cleanup**: DELETE with index = O(n) where n = expired webhooks

### Storage

- Per webhook: ~500 bytes (payload varies)
- Queue table growth: 10-100 rows/day under normal load
- TTL cleanup: Automatic after 5 minutes

## Limitations & Future Improvements

### Current Limitations

- ⚠️ 5-minute TTL may be too short in high-latency scenarios
- ⚠️ Max 3 retries may not be enough for systemic issues
- ⚠️ No prioritization (FIFO order)
- ⚠️ Background job must be running (not distributed)

### Possible Improvements

1. **Configurable retry policy** per gateway
2. **Exponential backoff** instead of fixed 30s intervals
3. **Dead letter queue** for failed webhooks (for manual investigation)
4. **Webhook priority levels** (e.g., capture > refund)
5. **Distributed replay** using message queue (RabbitMQ, Redis)
6. **Metrics export** to Prometheus/Datadog
