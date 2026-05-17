# Webhook Deduplication Quick Start (A5.4)

Get webhook deduplication working in 5 minutes.

## What You'll Do

1. ✅ Initialize deduplication service
2. ✅ Add deduplication to webhook handler
3. ✅ Test duplicate handling
4. ✅ Verify idempotent responses

## Prerequisites

- ✅ PostgreSQL running with `processed_webhook_events` table (migration 005)
- ✅ Webhook signature verification middleware in place
- ✅ Express.js server

## Step 1: Initialize Service

```javascript
// src/app.js
const WebhookDeduplicationService = require('./services/webhook-dedup.service');
const pool = require('./config/database').getPool();

const dedupService = new WebhookDeduplicationService(pool);

// Make service available to routes
app.locals.dedupService = dedupService;
```

## Step 2: Add to Webhook Route

```javascript
// src/routes/webhooks.routes.js
const express = require('express');
const router = express.Router();

router.post(
  '/razorpay',
  require('../middleware/webhook-signature')('razorpay'), // ← Verify signature first
  async (req, res, next) => {
    try {
      const dedupService = req.app.locals.dedupService;

      const result = await dedupService.processWebhookEvent({
        gateway: 'razorpay',
        payload: req.body,
        eventType: req.body.event,

        // Processor called only for NEW events
        processor: async (client, eventRecord) => {
          const { eventId, payload } = eventRecord;

          // Process the webhook within transaction
          // - Update transaction state
          // - Create state log
          // - Notify external systems

          const transactionId = await updateTransactionFromWebhook(
            client,
            payload
          );

          return { transactionId };
        }
      });

      // Respond immediately with 200
      // (idempotent for both new and duplicate)
      res.json({
        status: result.isDuplicate ? 'acknowledged' : 'received',
        eventId: result.eventId,
        isDuplicate: result.isDuplicate,
        transactionId: result.transactionId,
      });
    } catch (error) {
      next(error);
    }
  }
);

module.exports = router;
```

## Step 3: Implement Processor

The processor handles actual webhook event processing:

```javascript
// src/services/webhook-processor.js
async function updateTransactionFromWebhook(client, payload) {
  // Extract transaction info from payload
  const { payment_id, status, amount } = payload;

  // Find transaction by gateway reference
  const txnResult = await client.query(
    `SELECT id, state FROM transactions WHERE gateway_reference = $1`,
    [payment_id]
  );

  if (txnResult.rows.length === 0) {
    throw new Error(`Transaction not found: ${payment_id}`);
  }

  const transaction = txnResult.rows[0];

  // Update transaction state
  const newState = mapGatewayStatusToState(status);

  await client.query(
    `UPDATE transactions SET state = $1, updated_at = NOW() WHERE id = $2`,
    [newState, transaction.id]
  );

  // Log state transition
  await client.query(
    `INSERT INTO transaction_state_log (transaction_id, from_state, to_state, event_source, metadata)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      transaction.id,
      transaction.state,
      newState,
      'WEBHOOK',
      JSON.stringify({ gateway_status: status, amount })
    ]
  );

  return transaction.id;
}
```

## Step 4: Test Duplicate Handling

### Simulate First Webhook

```bash
curl -X POST http://localhost:3000/webhooks/razorpay \
  -H "Content-Type: application/json" \
  -H "X-Razorpay-Signature: YOUR_SIGNATURE" \
  -d '{
    "event_id": "evt_test_001",
    "event": "payment.authorized",
    "created_at": 1620000000,
    "payload": {
      "payment": {
        "entity": "payment",
        "id": "pay_test_001",
        "status": "authorized",
        "amount": 100000
      }
    }
  }'
```

**Response:**
```json
{
  "status": "received",
  "eventId": "evt_test_001",
  "isDuplicate": false,
  "transactionId": "550e8400-e29b-41d4-a716-446655440000"
}
```

### Resend Same Webhook

```bash
# Exact same webhook (same event_id)
curl -X POST http://localhost:3000/webhooks/razorpay \
  -H "Content-Type: application/json" \
  -H "X-Razorpay-Signature: YOUR_SIGNATURE" \
  -d '{
    "event_id": "evt_test_001",
    "event": "payment.authorized",
    ...
  }'
```

**Response:**
```json
{
  "status": "acknowledged",
  "eventId": "evt_test_001",
  "isDuplicate": true,
  "transactionId": "550e8400-e29b-41d4-a716-446655440000"
}
```

✅ **Notice:** Same transaction ID returned, processor not called again

## Step 5: Add All Four Gateways

### Stripe

```javascript
router.post(
  '/stripe',
  require('../middleware/webhook-signature')('stripe'),
  async (req, res, next) => {
    try {
      const result = await dedupService.processWebhookEvent({
        gateway: 'stripe',
        payload: req.body,
        eventType: req.body.type,
        processor: async (client, eventRecord) => {
          return await updateTransactionFromWebhook(client, req.body.data.object);
        }
      });
      res.json({ status: result.isDuplicate ? 'acknowledged' : 'received' });
    } catch (error) {
      next(error);
    }
  }
);
```

### PayU

```javascript
router.post(
  '/payu',
  require('../middleware/webhook-signature')('payu'),
  async (req, res, next) => {
    try {
      const result = await dedupService.processWebhookEvent({
        gateway: 'payu',
        payload: req.body,
        eventType: req.body.event_type || 'payment.completed',
        processor: async (client, eventRecord) => {
          return await updateTransactionFromWebhook(client, req.body);
        }
      });
      res.json({ status: result.isDuplicate ? 'acknowledged' : 'received' });
    } catch (error) {
      next(error);
    }
  }
);
```

### UPI

```javascript
router.post(
  '/upi',
  require('../middleware/webhook-signature')('upi'),
  async (req, res, next) => {
    try {
      const result = await dedupService.processWebhookEvent({
        gateway: 'upi',
        payload: req.body,
        eventType: req.body.type || 'payment.completed',
        processor: async (client, eventRecord) => {
          return await updateTransactionFromWebhook(client, req.body);
        }
      });
      res.json({ status: result.isDuplicate ? 'acknowledged' : 'received' });
    } catch (error) {
      next(error);
    }
  }
);
```

## Step 6: Verify in Database

Check that webhooks are being deduplicated:

```bash
# Connect to PostgreSQL
psql -U postgres -d payment_db

# View processed webhooks
SELECT gateway, event_id, event_type, transaction_id, processed_at
FROM processed_webhook_events
ORDER BY processed_at DESC
LIMIT 10;
```

**Sample Output:**
```
 gateway  | event_id      | event_type              | transaction_id           | processed_at
----------+---------------+-------------------------+--------------------------+---------------------
 razorpay | evt_test_001  | payment.authorized      | 550e8400-e29b-41d4-... | 2026-05-07 10:15:30
 stripe   | evt_s123456   | payment_intent.succeeded| 550e8400-e29b-41d4-... | 2026-05-07 10:14:15
 payu     | 20260507001   | payment.completed       | 550e8400-e29b-41d4-... | 2026-05-07 10:13:00
```

## Step 7: Verify Statistics

```javascript
// Test endpoint
app.get('/admin/webhooks/stats', async (req, res) => {
  const stats = await dedupService.getStatistics();
  res.json(stats);
});
```

```bash
curl http://localhost:3000/admin/webhooks/stats
```

**Response:**
```json
[
  {
    "gateway": "razorpay",
    "total_events": 142,
    "unique_transactions": 135,
    "events_last_hour": 12,
    "events_last_24h": 95,
    "oldest_event": "2026-04-20T00:00:00Z",
    "newest_event": "2026-05-07T10:15:30Z"
  },
  {
    "gateway": "stripe",
    "total_events": 89,
    "unique_transactions": 87,
    "events_last_hour": 3,
    "events_last_24h": 45,
    "oldest_event": "2026-05-01T00:00:00Z",
    "newest_event": "2026-05-07T10:14:15Z"
  }
]
```

## Common Issues

### "Event ID not found in webhook payload"

**Cause:** Field name not recognized for gateway

**Fix:** Check webhook payload structure:

```bash
# Log the actual payload
console.log(JSON.stringify(req.body, null, 2));
```

Then update [extractEventId](../src/repositories/webhook-dedup.repo.js#L20) with correct field name.

### Duplicate not recognized

**Cause:** Same event with slightly different payload

**Solution:** Deduplication uses event_id only (not payload hash). If event_id matches, it's a duplicate regardless of payload differences.

### processor Not Called

**Expected Behavior:** ✅ This is correct for duplicates!

Only NEW events call the processor. Duplicates return immediately.

```javascript
// Verify in logs
if (result.isDuplicate) {
  console.log('Webhook already processed, skipping processor');
} else {
  console.log('New webhook processed');
}
```

### Transaction Not Updated

**Verify:** Check processor is updating correctly:

```javascript
processor: async (client, eventRecord) => {
  console.log('Processor called for event:', eventRecord.eventId);
  const txnId = await updateTransactionFromWebhook(client, eventRecord.payload);
  console.log('Updated transaction:', txnId);
  return { transactionId: txnId };
}
```

## Next Steps

1. **Setup Cleanup Job** (optional but recommended)
   ```javascript
   const cron = require('node-cron');
   cron.schedule('0 2 * * *', async () => {
     const result = await dedupService.cleanupOldEvents(90);
     console.log(`Deleted ${result.deletedRows} old webhook events`);
   });
   ```

2. **Add Monitoring**
   - Track duplicate rate
   - Monitor processing latency
   - Set up alerts for missing events

3. **Test with Production Traffic**
   - Enable webhook forwarding from gateway
   - Monitor race conditions
   - Verify state transitions

4. **Document Processor Logic**
   - How to map gateway status → transaction state
   - Which fields trigger notifications
   - Rollback scenarios

## Reference

- **Full Documentation**: [webhook-deduplication-a5.4.md](webhook-deduplication-a5.4.md)
- **Repository**: [webhook-dedup.repo.js](../src/repositories/webhook-dedup.repo.js)
- **Service**: [webhook-dedup.service.js](../src/services/webhook-dedup.service.js)
- **Tests**: [webhook-dedup.service.test.js](../tests/unit/services/webhook-dedup.service.test.js)
