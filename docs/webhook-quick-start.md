# Webhook Signature Verification - Quick Start

## 5-Minute Setup

### 1. Set Environment Variables

```bash
# .env
RAZORPAY_WEBHOOK_SECRET=rzp_live_your_secret_here
STRIPE_WEBHOOK_SECRET=whsec_live_your_secret_here
PAYU_MERCHANT_KEY=your_merchant_key
PAYU_MERCHANT_SALT=your_merchant_salt
UPI_WEBHOOK_SECRET=your_upi_api_key
```

### 2. Add Raw Body Middleware

```javascript
const express = require('express');
const app = express();

// IMPORTANT: Add raw body parser BEFORE routes
app.use(express.raw({ type: 'application/json' }), (req, res, next) => {
  req.rawBody = req.body; // Preserve raw body for signature verification
  next();
});

// Then parse JSON for other routes
app.use(express.json());
```

### 3. Add Webhook Routes

```javascript
const createWebhookSignatureMiddleware = require('./middleware/webhook-signature');

app.post(
  '/webhooks/razorpay',
  createWebhookSignatureMiddleware('razorpay'),
  webhookHandler
);

app.post(
  '/webhooks/stripe',
  createWebhookSignatureMiddleware('stripe'),
  webhookHandler
);

app.post(
  '/webhooks/payu',
  createWebhookSignatureMiddleware('payu'),
  webhookHandler
);

app.post(
  '/webhooks/upi',
  createWebhookSignatureMiddleware('upi'),
  webhookHandler
);

async function webhookHandler(req, res) {
  const { webhookGateway } = req;
  const body = typeof req.rawBody === 'string'
    ? JSON.parse(req.rawBody)
    : req.rawBody;

  logger.info(`${webhookGateway} webhook received`, { body });

  // Process webhook event
  await processWebhookEvent(webhookGateway, body);

  res.json({ status: 'received' });
}
```

### 4. Process Events

```javascript
async function processWebhookEvent(gateway, body) {
  switch (gateway) {
    case 'razorpay':
      if (body.event === 'payment.authorized') {
        await handlePaymentAuthorized(body.payload.payment);
      }
      break;

    case 'stripe':
      if (body.type === 'charge.succeeded') {
        await handleChargeSucceeded(body.data.object);
      }
      break;

    case 'payu':
      if (body.status === 'success') {
        await handlePaymentSuccess(body);
      }
      break;

    case 'upi':
      if (body.status === 'SUCCESS') {
        await handleUpiPaymentSuccess(body);
      }
      break;
  }
}
```

## Gateway-Specific Details

### Razorpay
- **Header**: `X-Razorpay-Signature`
- **Method**: HMAC-SHA256
- **Get Secret**: Dashboard → Settings → Webhooks → Copy secret
- **Test**: `rzp_test_*` keys in test mode

### Stripe  
- **Header**: `Stripe-Signature` (format: `t=1234567890,v1=signature`)
- **Method**: HMAC-SHA256 with timestamp
- **Get Secret**: Dashboard → Webhooks → Signing secret
- **Test**: Use `stripe` CLI for testing: `stripe listen --forward-to localhost:3000/webhooks/stripe`

### PayU
- **Field**: `hash` in request body
- **Method**: SHA-512
- **Get Keys**: Dashboard → Merchant Settings → Keys
- **Test**: Merchant/test/salt values provided

### UPI
- **Headers**: `X-Signature`, `X-Verify`, or `X-UPI-Signature`
- **Method**: HMAC-SHA256
- **Get Secret**: UPI provider dashboard
- **Test**: Provider-specific test webhook format

## Common Issues

### "Webhook signature verification failed"
1. Wrong secret → copy from correct gateway dashboard
2. Raw body not preserved → check middleware order
3. Timestamp expired (Stripe only) → time sync between servers
4. Wrong field order (PayU only) → verify field names

### "Webhook secret not configured"
1. Environment variable not set
2. Variable name misspelled
3. .env file not loaded → use `require('dotenv').config()`

### Middleware not firing
1. Route defined after middleware that parses JSON
2. Content-Type not `application/json`
3. Headers case mismatch (should be lowercase in Node)

## Testing Locally

### Option 1: Ngrok + Gateway Dashboard
```bash
# Start ngrok tunnel
ngrok http 3000

# Set webhook URL in gateway dashboard to
https://xxxxx.ngrok.io/webhooks/razorpay

# Send test webhook from dashboard
```

### Option 2: Send Manual Test Webhook
```bash
# Generate valid signature
BODY='{"id":"123"}'
SECRET='your-webhook-secret'
SIG=$(echo -n "$BODY" | openssl dgst -sha256 -hmac "$SECRET" | sed 's/^.* //')

# Send request
curl -X POST http://localhost:3000/webhooks/razorpay \
  -H "X-Razorpay-Signature: $SIG" \
  -H "Content-Type: application/json" \
  -d "$BODY"
```

### Option 3: Unit Tests
```javascript
const WebhookSignatureVerifier = require('./services/webhook-signature-verifier.service');

const verifier = new WebhookSignatureVerifier();
const body = JSON.stringify({ id: '123' });
const secret = 'test-secret';

// Razorpay
const sig = crypto
  .createHmac('sha256', secret)
  .update(body)
  .digest('hex');

const isValid = verifier.verifyRazorpaySignature(body, sig, secret);
console.log('Valid:', isValid); // true
```

## Performance Tips

1. **Async processing**: Don't wait for event processing to complete
   ```javascript
   res.json({ status: 'received' });
   // Process in background
   processWebhookEvent(gateway, body).catch(err => logger.error(err));
   ```

2. **Deduplication**: Track processed webhook IDs
   ```javascript
   const webhookId = body.id || body.event_id;
   if (await isProcessed(webhookId)) return;
   ```

3. **Error handling**: Retry logic for failed processing
   ```javascript
   try {
     await processWebhookEvent(gateway, body);
   } catch (error) {
     await queueForRetry(gateway, body, error);
   }
   ```

## Production Checklist

- [ ] All webhook secrets configured in environment
- [ ] Raw body middleware added before JSON parser
- [ ] Webhook routes protected with signature middleware
- [ ] Error handling in place for processing failures
- [ ] Deduplication logic implemented
- [ ] Logging configured for audit trail
- [ ] Monitoring/alerting set up for failures
- [ ] Rate limiting on webhook endpoints
- [ ] HTTPS enforced (never HTTP for webhooks)
- [ ] Test webhooks working end-to-end

## References

- [Full Webhook Documentation](./webhook-signature-verification.md)
- [Razorpay Webhooks](https://razorpay.com/docs/webhooks/)
- [Stripe Webhooks](https://stripe.com/docs/webhooks)
- [PayU Webhooks](https://www.payumoney.com/developer/webhook)
- [UPI Webhooks](https://www.npci.org.in/)
