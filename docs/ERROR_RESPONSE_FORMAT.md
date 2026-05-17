# A7.2 Standard Error Response Format

## Overview

All API errors follow a consistent, standardized format as defined in A7.2. This ensures:
- **Consistency**: All errors have the same structure regardless of endpoint
- **Clarity**: Clients receive clear, actionable error messages
- **Traceability**: Request IDs enable debugging and support
- **Standardization**: Gateway-specific errors are translated to standard codes

## Response Format

### Error Response Structure

```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable error message",
    "details": {
      "field": "specific error details",
      "suggestion": "How to fix this error"
    }
  },
  "request_id": "550e8400-e29b-41d4-a716-446655440000",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Field Descriptions

| Field | Type | Description |
|-------|------|-------------|
| `success` | Boolean | Always `false` for errors |
| `error.code` | String | Machine-readable error code |
| `error.message` | String | Human-readable error description |
| `error.details` | Object | Additional error context (optional) |
| `request_id` | String | Unique request identifier for tracing |
| `timestamp` | String | ISO 8601 timestamp of error occurrence |

## Standard Error Codes

### Authentication Errors (401)

#### MISSING_API_KEY
```json
{
  "success": false,
  "error": {
    "code": "MISSING_API_KEY",
    "message": "Missing X-API-Key header"
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

#### INVALID_API_KEY
```json
{
  "success": false,
  "error": {
    "code": "INVALID_API_KEY",
    "message": "Invalid API key provided"
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Validation Errors (400)

#### VALIDATION_ERROR
```json
{
  "success": false,
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed",
    "details": {
      "errors": [
        {
          "field": "amountPaise",
          "message": "\"amountPaise\" must be a positive integer",
          "code": "number.positive"
        },
        {
          "field": "currency",
          "message": "\"currency\" must be one of [INR, USD, EUR]",
          "code": "any.only"
        }
      ]
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Payment Errors (4xx-5xx)

#### PAYMENT_AUTH_FAILED (400)
```json
{
  "success": false,
  "error": {
    "code": "PAYMENT_AUTH_FAILED",
    "message": "Payment authorisation was declined by the issuing bank.",
    "details": {
      "gateway": "razorpay",
      "gateway_error_code": "BAD_REQUEST_ERROR",
      "gateway_error_description": "The card issuer has declined this transaction.",
      "suggestion": "Please try a different payment method or contact your bank."
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

#### PAYMENT_TIMEOUT (504)
```json
{
  "success": false,
  "error": {
    "code": "PAYMENT_TIMEOUT",
    "message": "Payment processing timed out. Please try again.",
    "details": {
      "gateway": "stripe",
      "gateway_error_code": "TIMEOUT",
      "suggestion": "Please check the payment status before retrying."
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Rate Limiting Errors (429)

#### RATE_LIMIT_EXCEEDED
```json
{
  "success": false,
  "error": {
    "code": "RATE_LIMIT_EXCEEDED",
    "message": "Too many requests. Please try again later.",
    "details": {
      "retry_after_seconds": 45,
      "window_ms": 60000
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

**Headers also include:**
```
Retry-After: 45
X-RateLimit-Limit: 10
X-RateLimit-Remaining: 0
X-RateLimit-Reset: 1710854400
```

### Not Found Errors (404)

#### RESOURCE_NOT_FOUND
```json
{
  "success": false,
  "error": {
    "code": "RESOURCE_NOT_FOUND",
    "message": "Payment with identifier \"pay-uuid\" not found",
    "details": {
      "resourceType": "Payment",
      "identifier": "pay-uuid"
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### State Management Errors (400/409)

#### INVALID_STATE_TRANSITION
```json
{
  "success": false,
  "error": {
    "code": "INVALID_STATE_TRANSITION",
    "message": "Cannot transition from CAPTURED on event CAPTURE_SUCCESS",
    "details": {
      "fromState": "CAPTURED",
      "event": "CAPTURE_SUCCESS"
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Gateway Errors (5xx)

#### GATEWAY_UNAVAILABLE (502)
```json
{
  "success": false,
  "error": {
    "code": "GATEWAY_UNAVAILABLE",
    "message": "Payment gateway is currently unavailable. Please try again later.",
    "details": {
      "gateway": "payu",
      "gateway_error_code": "PAYMENT_GATEWAY_ERROR",
      "gateway_error_description": "PayU service temporarily down",
      "suggestion": "Please try again in a few moments."
    }
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

### Server Errors (5xx)

#### INTERNAL_SERVER_ERROR
```json
{
  "success": false,
  "error": {
    "code": "INTERNAL_SERVER_ERROR",
    "message": "An unexpected error occurred"
  },
  "request_id": "req-uuid",
  "timestamp": "2025-03-19T10:30:00.000Z"
}
```

## Gateway Error Translation

Gateway-specific errors are automatically translated to standard error codes:

### Razorpay → Standard Mapping

| Razorpay Code | Standard Code | HTTP Status |
|---|---|---|
| `BAD_REQUEST_ERROR` | `PAYMENT_AUTH_FAILED` | 400 |
| `GATEWAY_ERROR` | `GATEWAY_UNAVAILABLE` | 502 |
| `GATEWAY_TIMEOUT` | `PAYMENT_TIMEOUT` | 504 |
| `INVALID_API_KEY` | `GATEWAY_CONFIG_ERROR` | 500 |

### Stripe → Standard Mapping

| Stripe Code | Standard Code | HTTP Status |
|---|---|---|
| `card_error` | `PAYMENT_AUTH_FAILED` | 400 |
| `rate_limit` | `RATE_LIMIT_EXCEEDED` | 429 |
| `authentication_error` | `GATEWAY_AUTH_FAILED` | 401 |
| `api_error` | `GATEWAY_UNAVAILABLE` | 502 |

### PayU → Standard Mapping

| PayU Code | Standard Code | HTTP Status |
|---|---|---|
| `PAYMENT_GATEWAY_ERROR` | `GATEWAY_UNAVAILABLE` | 502 |
| `INVALID_TRANSACTION` | `INVALID_REQUEST` | 400 |
| `TIMEOUT` | `PAYMENT_TIMEOUT` | 504 |

### UPI → Standard Mapping

| UPI Code | Standard Code | HTTP Status |
|---|---|---|
| `TRANSACTION_DECLINED` | `PAYMENT_AUTH_FAILED` | 400 |
| `DEVICE_ERROR` | `UPI_ERROR` | 500 |
| `NETWORK_ERROR` | `NETWORK_ERROR` | 502 |

## Error Details

### Error Details by Type

#### Validation Errors
```json
{
  "errors": [
    {
      "field": "fieldName",
      "message": "Error message",
      "code": "joi_error_code"
    }
  ]
}
```

#### Gateway Errors
```json
{
  "gateway": "gateway_name",
  "gateway_error_code": "original_error_code",
  "gateway_error_description": "Original gateway error message",
  "suggestion": "How to resolve this issue"
}
```

#### Rate Limit Errors
```json
{
  "retry_after_seconds": 60,
  "window_ms": 60000
}
```

#### State Transition Errors
```json
{
  "fromState": "CREATED",
  "event": "CAPTURE_SUCCESS",
  "toState": "CAPTURED"
}
```

## Client Error Handling

### Example: Handle Different Error Types

```javascript
async function createPayment(paymentData) {
  try {
    const response = await fetch('/api/v1/payments', {
      method: 'POST',
      headers: {
        'X-API-Key': 'your-api-key',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(paymentData)
    });

    const result = await response.json();

    if (!response.ok) {
      // Handle different error types
      switch (result.error.code) {
        case 'VALIDATION_ERROR':
          console.error('Invalid input:', result.error.details.errors);
          break;

        case 'PAYMENT_AUTH_FAILED':
          console.error('Payment declined:', result.error.details.suggestion);
          break;

        case 'RATE_LIMIT_EXCEEDED':
          const retryAfter = result.error.details.retry_after_seconds;
          console.warn(`Rate limited. Retry after ${retryAfter}s`);
          break;

        case 'INVALID_API_KEY':
          console.error('Authentication failed');
          break;

        default:
          console.error('Error:', result.error.message);
      }
      
      // Log for debugging
      console.log('Request ID:', result.request_id);
      throw new Error(result.error.code);
    }

    return result.data;
  } catch (error) {
    console.error('Request failed:', error);
  }
}
```

### Error Retry Logic

```javascript
async function retryWithBackoff(fn, maxRetries = 3) {
  let lastError;
  
  for (let attempt = 1; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      
      // Don't retry on client errors (4xx)
      if (error.statusCode >= 400 && error.statusCode < 500) {
        throw error;
      }
      
      // Exponential backoff for server errors
      const delay = Math.pow(2, attempt - 1) * 1000;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  
  throw lastError;
}
```

## Best Practices

### 1. Always Log Request ID
```javascript
// Client-side logging
console.error(`Error: ${error.error.code}`, error.request_id);
```

### 2. Use Suggestions
```javascript
// Display user-friendly suggestion if available
if (error.error.details?.suggestion) {
  showUserMessage(error.error.details.suggestion);
}
```

### 3. Check Retry-After Header
```javascript
// For rate limit errors
const retryAfter = response.headers['retry-after'];
if (retryAfter) {
  await waitSeconds(parseInt(retryAfter));
}
```

### 4. Report Gateway Errors with Context
```javascript
// Include gateway information in error reports
if (error.error.details?.gateway) {
  reportError({
    code: error.error.code,
    gateway: error.error.details.gateway,
    gatewayError: error.error.details.gateway_error_code,
    requestId: error.request_id
  });
}
```

## Testing Error Scenarios

### Test Validation Error
```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "X-API-Key: test-key" \
  -H "Content-Type: application/json" \
  -d '{
    "amountPaise": -100,
    "currency": "INVALID"
  }'
```

### Test Authentication Error
```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Content-Type: application/json" \
  -d '{ "amountPaise": 100 }'
```

### Test Rate Limit
```bash
# Make 11 rapid requests to /api/v1/payments (limit is 10/min)
for i in {1..15}; do
  curl -X GET http://localhost:3000/api/v1/payments/dummy \
    -H "X-API-Key: test-key"
done
```

## Changelog

**Version 1.0.0 (A7.2)**
- Standardized error response format
- Added timestamp to all error responses
- Gateway error translation with suggestions
- Detailed validation error reporting
- Rate limit error details with retry-after
- Request ID correlation for debugging
- Sensitive data sanitization in logs

## Support

For questions about error handling:
1. Review this documentation
2. Check API specification at `docs/api-specification.yaml`
3. Review integration tests in `tests/integration/`
4. Consult error source code in `src/errors/`
