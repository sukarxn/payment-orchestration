# Quick Start Guide - Payment Orchestration API

## Setup

### 1. Environment Configuration

Create a `.env` file:
```
# Database
DATABASE_URL=postgresql://user:password@localhost:5432/payment_orchestration

# Redis (optional, for distributed rate limiting)
REDIS_URL=redis://localhost:6379

# API Keys (comma-separated for multiple keys)
VALID_API_KEYS=test-api-key-12345,production-key-abc123

# Node Environment
NODE_ENV=development

# Server Port
PORT=3000
```

### 2. Start the Server

```bash
# Install dependencies
npm install

# Run migrations
npm run migrate

# Development mode (with hot reload)
npm run dev

# Production mode
npm start
```

The API will be available at `http://localhost:3000`

## API Usage

### Authentication

All protected endpoints require the `X-API-Key` header:

```bash
curl -H "X-API-Key: test-api-key-12345" http://localhost:3000/api/v1/payments
```

### Standard Response Format

**Success (2xx):**
```json
{
  "success": true,
  "data": { "id": "uuid", "state": "CREATED" },
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```

**Error (4xx/5xx):**
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": { "errors": [...] }
  },
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```

## Common Endpoints

### Create Payment

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "X-API-Key: test-api-key-12345" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: unique-request-id" \
  -d '{
    "merchantId": "merchant_123",
    "merchantOrderId": "order_abc",
    "amountPaise": 100000,
    "currency": "INR",
    "paymentMethod": "CARD"
  }'
```

**Response:**
```json
{
  "success": true,
  "data": {
    "id": "payment-uuid",
    "merchantId": "merchant_123",
    "merchantOrderId": "order_abc",
    "amountPaise": "100000",
    "currency": "INR",
    "state": "CREATED",
    "paymentMethod": "CARD",
    "createdAt": "2024-05-10T10:00:00Z",
    "updatedAt": "2024-05-10T10:00:00Z"
  },
  "requestId": "request-uuid"
}
```

### Get Payment Details

```bash
curl -X GET http://localhost:3000/api/v1/payments/payment-uuid \
  -H "X-API-Key: test-api-key-12345"
```

### Query by Merchant Order ID

```bash
curl -X GET "http://localhost:3000/api/v1/payments?merchant_order_id=order_abc" \
  -H "X-API-Key: test-api-key-12345"
```

### Get Payment Timeline

```bash
curl -X GET http://localhost:3000/api/v1/payments/payment-uuid/timeline \
  -H "X-API-Key: test-api-key-12345"
```

### Capture Authorized Payment

```bash
curl -X POST http://localhost:3000/api/v1/payments/payment-uuid/capture \
  -H "X-API-Key: test-api-key-12345" \
  -H "Content-Type: application/json" \
  -d '{
    "amountPaise": 100000
  }'
```

### Refund Payment

```bash
curl -X POST http://localhost:3000/api/v1/payments/payment-uuid/refund \
  -H "X-API-Key: test-api-key-12345" \
  -H "Content-Type: application/json" \
  -d '{
    "amountPaise": 100000,
    "reason": "Customer requested refund"
  }'
```

### List Gateways

```bash
curl -X GET http://localhost:3000/api/v1/gateways \
  -H "X-API-Key: test-api-key-12345"
```

### Get Gateway Health

```bash
curl -X GET http://localhost:3000/api/v1/gateways/razorpay/health \
  -H "X-API-Key: test-api-key-12345"
```

### Get Gateway Metrics

```bash
curl -X GET http://localhost:3000/api/v1/gateways/razorpay/metrics \
  -H "X-API-Key: test-api-key-12345"
```

### Get Routing Configuration

```bash
curl -X GET http://localhost:3000/api/v1/routing/config \
  -H "X-API-Key: test-api-key-12345"
```

### Update Routing Configuration

```bash
curl -X PUT http://localhost:3000/api/v1/routing/config \
  -H "X-API-Key: test-api-key-12345" \
  -H "Content-Type: application/json" \
  -d '{
    "routes": [
      {
        "gateway": "razorpay",
        "weight": 60
      },
      {
        "gateway": "stripe",
        "weight": 40
      }
    ]
  }'
```

### Trigger Reconciliation

```bash
curl -X POST http://localhost:3000/api/v1/reconciliation/trigger \
  -H "X-API-Key: test-api-key-12345"
```

**Response:**
```json
{
  "success": true,
  "data": {
    "runId": "reconciliation-uuid",
    "status": "PENDING",
    "message": "Reconciliation run triggered successfully"
  },
  "requestId": "request-uuid"
}
```

### Get Reconciliation Report

```bash
curl -X GET http://localhost:3000/api/v1/reconciliation/reports/reconciliation-uuid \
  -H "X-API-Key: test-api-key-12345"
```

### System Health Check

```bash
curl -X GET http://localhost:3000/api/v1/health
```

**Response:**
```json
{
  "success": true,
  "data": {
    "status": "UP",
    "timestamp": "2024-05-10T10:00:00Z",
    "services": {
      "database": "UP"
    }
  },
  "requestId": "request-uuid"
}
```

## Webhook Receivers

### Razorpay Webhook

```bash
curl -X POST http://localhost:3000/api/v1/webhooks/razorpay \
  -H "Content-Type: application/json" \
  -d '{
    "event": "payment.authorized",
    "payload": {
      "payment": {
        "id": "pay_123",
        "amount": 100000
      }
    }
  }'
```

### Stripe Webhook

```bash
curl -X POST http://localhost:3000/api/v1/webhooks/stripe \
  -H "Content-Type: application/json" \
  -d '{
    "type": "payment_intent.succeeded",
    "data": {
      "object": {
        "id": "pi_123"
      }
    }
  }'
```

### PayU Webhook

```bash
curl -X POST http://localhost:3000/api/v1/webhooks/payu \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "payment.success",
    "transaction": {
      "id": "txn_123"
    }
  }'
```

### UPI Webhook

```bash
curl -X POST http://localhost:3000/api/v1/webhooks/upi \
  -H "Content-Type: application/json" \
  -d '{
    "event_type": "payment.success",
    "transaction": {
      "id": "upi_123"
    }
  }'
```

## Rate Limiting

### Global Rate Limit
- 100 requests per 15 minutes per IP

### Payment Endpoint Rate Limit
- 10 requests per minute per API key

**Rate Limit Headers:**
```
X-RateLimit-Limit: 100
X-RateLimit-Remaining: 99
X-RateLimit-Reset: 1620000000
```

**Rate Limit Error (429):**
```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests. Please try again later."
  },
  "requestId": "request-uuid"
}
```

## Idempotency

Use the `Idempotency-Key` header to make payment creation requests idempotent:

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "X-API-Key: test-api-key-12345" \
  -H "Idempotency-Key: unique-key-12345" \
  -d '{ ... }'
```

Duplicate requests with the same `Idempotency-Key` within 24 hours will return the same response.

## Request Tracing

### Custom Request ID

Use `X-Request-ID` header to track requests across systems:

```bash
curl -X GET http://localhost:3000/api/v1/payments/uuid \
  -H "X-API-Key: test-api-key-12345" \
  -H "X-Request-ID: my-custom-request-id"
```

All responses include the `requestId` for logging and debugging.

## Error Codes

| Code | HTTP Status | Description |
|------|------------|-------------|
| `MISSING_API_KEY` | 401 | Missing X-API-Key header |
| `INVALID_API_KEY` | 401 | Invalid API key |
| `VALIDATION_ERROR` | 400 | Input validation failed |
| `PAYMENT_NOT_FOUND` | 404 | Payment ID not found |
| `GATEWAY_NOT_FOUND` | 404 | Gateway not found |
| `REPORT_NOT_FOUND` | 404 | Reconciliation report not found |
| `INVALID_STATE` | 400 | Invalid payment state for operation |
| `INVALID_AMOUNT` | 400 | Invalid payment amount |
| `RATE_LIMIT_EXCEEDED` | 429 | Too many requests |
| `INTERNAL_SERVER_ERROR` | 500 | Server error |

## Testing

### Run All Tests

```bash
npm run test
```

### Run Tests in Watch Mode

```bash
npm run test:watch
```

### Run Specific Test File

```bash
npm run test tests/integration/api.integration.test.js
```

## OpenAPI Documentation

View the complete OpenAPI 3.0 specification at `docs/api-specification.yaml`

### View in Swagger UI

1. Go to [Swagger Editor](https://editor.swagger.io/)
2. Open `docs/api-specification.yaml`
3. Explore interactive API documentation

## Logging

View application logs in development:

```bash
# Development logs include debug information
npm run dev

# Production logs (JSON format)
NODE_ENV=production npm start | jq
```

## Troubleshooting

### "Invalid API Key"
- Ensure `VALID_API_KEYS` env var is set
- Check X-API-Key header is included
- Verify key matches configured key

### "Validation error"
- Check request payload format
- Verify all required fields are included
- Check field types match schema

### "PAYMENT_NOT_FOUND"
- Verify payment UUID is correct
- Payment may have been deleted
- Check you're querying correct payment

### "Connection refused"
- Ensure database is running
- Check `DATABASE_URL` env var
- Verify migrations have been run (`npm run migrate`)

### Rate limit errors
- Wait for rate limit to reset
- Check X-RateLimit-Reset header for timestamp
- Implement exponential backoff in client

## Production Deployment

1. Set `NODE_ENV=production`
2. Configure real database and Redis URLs
3. Set production API keys
4. Enable HTTPS/TLS
5. Configure CORS headers
6. Set up monitoring and alerting
7. Deploy database migrations
8. Set up log aggregation
9. Configure CDN for static assets
10. Enable rate limiting per client

## Support

For issues or questions:
1. Check documentation at `docs/`
2. Review implementation details in `IMPLEMENTATION_CHECKLIST.md`
3. Check API specification at `docs/api-specification.yaml`
4. Review integration tests for usage examples

---

**API Version**: 1.0.0  
**Last Updated**: 2024-05-10  
**Status**: Production Ready ✅
