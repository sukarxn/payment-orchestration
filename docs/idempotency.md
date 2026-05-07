# IdempotencyService Implementation Guide

## Overview

The `IdempotencyService` implements the locking strategy from specification A4.1 to ensure that duplicate payment requests with the same idempotency key are handled safely without creating duplicate charges.

## Architecture

### Components

1. **IdempotencyService** (`src/services/idempotency.service.js`)
   - Core service implementing the A4.1 locking algorithm
   - Manages key state transitions (PROCESSING → COMPLETED/FAILED)
   - Caches responses for retry scenarios

2. **IdempotencyRepository** (`src/repositories/idempotency.repo.js`)
   - Data access layer for idempotency key operations
   - Handles all database interactions

3. **Idempotency Middleware** (`src/middleware/idempotency.js`)
   - Extracts idempotency keys from requests
   - Validates key format
   - Attaches service to request context

4. **Database Schema** (`migrations/004_create_idempotency_keys.sql`)
   - Stores idempotency key state with 24-hour expiry
   - Indexed for efficient lookups

## Key Features

### 1. Atomic Lock Acquisition
Uses PostgreSQL `ON CONFLICT DO NOTHING` for atomic lock semantics, preventing race conditions where two concurrent requests might both create duplicate charges.

### 2. Key State Management
- **PROCESSING**: Request is currently being handled
- **COMPLETED**: Request completed successfully, response is cached
- **FAILED**: Request failed, retry is allowed

### 3. Request Deduplication
- Returns cached response if same key is replayed
- Returns 409 Conflict if same key is currently processing
- Allows retry if previous attempt failed

### 4. Automatic Expiry
Idempotency keys expire after 24 hours, allowing keys to be reused after expiration.

## Usage

### Step 1: Add Middleware to Express App

```javascript
const express = require('express');
const pool = require('./config/database');
const createIdempotencyMiddleware = require('./middleware/idempotency');

const app = express();

// Add idempotency middleware early in the chain
app.use(createIdempotencyMiddleware(pool));

// Your routes...
```

### Step 2: Use in Route Handler

```javascript
const router = express.Router();

router.post('/payments', async (req, res, next) => {
  try {
    const { idempotencyService, idempotencyKey } = req;
    const paymentRequest = req.body;

    if (!idempotencyKey) {
      return res.status(400).json({
        error: 'MISSING_IDEMPOTENCY_KEY',
        message: 'Idempotency-Key header is required for payment requests'
      });
    }

    // Process payment with idempotency protection
    const { isRetry, cached, responseCode, result } = await idempotencyService.processWithIdempotency(
      idempotencyKey,
      paymentRequest,
      async () => {
        // Your actual payment processing logic
        return await gateway.charge(paymentRequest);
      }
    );

    // Include idempotency info in response headers
    res.set('Idempotency-Replayed', isRetry ? 'true' : 'false');
    res.set('Idempotency-Key', idempotencyKey);

    return res.status(responseCode).json({
      success: true,
      cached,
      isRetry,
      transaction: result
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
```

## Error Handling

### 409 Conflict Responses

The service returns `409 Conflict` in two scenarios:

1. **Request Already Processing**
   ```
   Another request with the same idempotency key is currently being processed
   Client should wait and retry after a delay
   ```

2. **Race Condition on Lock Acquisition**
   ```
   Two concurrent requests both tried to acquire the lock
   Client should retry with exponential backoff
   ```

### Example Error Response

```json
{
  "error": "IDEMPOTENCY_CONFLICT",
  "message": "Request already in progress with this idempotency key",
  "statusCode": 409,
  "details": {
    "idempotencyKey": "550e8400-e29b-41d4-a716-446655440000",
    "status": "PROCESSING"
  }
}
```

## Idempotency Key Format

- **Must be**: UUID v4 format
- **Example**: `550e8400-e29b-41d4-a716-446655440000`
- **Length**: 36 characters (including hyphens)

### Validation

Keys are validated using the pattern:
```
^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$
```

## Idempotency Key Extraction

The middleware extracts keys from (in priority order):

1. **Header**: `Idempotency-Key` or `X-Idempotency-Key`
2. **Query Parameter**: `idempotency_key`
3. **Request Body**: `idempotency_key` field

### Examples

**Header (Recommended)**
```bash
curl -X POST /payments \
  -H "Idempotency-Key: 550e8400-e29b-41d4-a716-446655440000" \
  -H "Content-Type: application/json" \
  -d '{"amount": 10000, "currency": "INR"}'
```

**Query Parameter**
```bash
curl -X POST "/payments?idempotency_key=550e8400-e29b-41d4-a716-446655440000" \
  -H "Content-Type: application/json" \
  -d '{"amount": 10000, "currency": "INR"}'
```

**Request Body**
```bash
curl -X POST /payments \
  -H "Content-Type: application/json" \
  -d '{
    "amount": 10000,
    "currency": "INR",
    "idempotency_key": "550e8400-e29b-41d4-a716-446655440000"
  }'
```

## Request Flow Diagram

```
Client Request
    ↓
Middleware: Extract & Validate Key
    ↓
[Is key valid UUID?] → No → 400 Bad Request
    ↓ Yes
[Key exists in DB?]
    ├─ No → Acquire Lock (PROCESSING)
    │   ├─ Lock acquired → Process Payment
    │   │   ├─ Success → Cache response (COMPLETED) → Return result
    │   │   └─ Failure → Mark as FAILED → Return error
    │   └─ Lock failed (race) → 409 Conflict
    │
    ├─ Yes, Status = PROCESSING → 409 Conflict (in-flight)
    │
    ├─ Yes, Status = COMPLETED → Return cached response
    │
    └─ Yes, Status = FAILED → Allow retry (re-attempt)
```

## Database Operations

### Check Key State
```sql
SELECT * FROM idempotency_keys WHERE key = $1;
```

### Acquire Lock
```sql
INSERT INTO idempotency_keys (key, request_hash, status, expires_at)
VALUES ($1, $2, 'PROCESSING', $3)
ON CONFLICT DO NOTHING
RETURNING key;
```

### Mark Completed
```sql
UPDATE idempotency_keys
SET status = 'COMPLETED', response_code = $1, response_body = $2
WHERE key = $3;
```

### Mark Failed
```sql
UPDATE idempotency_keys
SET status = 'FAILED'
WHERE key = $1;
```

## Performance Considerations

### 1. Connection Pool
Ensure adequate database connection pool size for concurrent requests.

### 2. Index Optimization
The schema includes an index on `expires_at` for efficient cleanup of expired keys.

### 3. Response Caching
Cached responses are stored in PostgreSQL's JSONB column, enabling efficient storage and retrieval.

### 4. Lock Duration
Locks are held only during payment processing. Total time typically < 5 seconds for most payment gateways.

## Cleanup Strategy

### Automatic Expiry
Keys automatically expire after 24 hours (configurable in service).

### Manual Cleanup
Run periodic cleanup to remove expired entries:

```javascript
// In a cron job or scheduled task
const IdempotencyRepository = require('./repositories/idempotency.repo');
const repo = new IdempotencyRepository(pool);

await repo.deleteExpired(); // Returns number of deleted rows
```

## Testing

### Unit Tests
- `tests/unit/services/idempotency.service.test.js`
- `tests/unit/middleware/idempotency.test.js`

### Integration Tests
- `tests/integration/services/idempotency.service.test.js`

### Running Tests
```bash
npm test -- idempotency
npm test -- idempotency.service.test
npm test -- idempotency.test
```

## Security Considerations

### 1. UUID v4 Requirement
- Enforces cryptographically random key generation client-side
- Prevents predictable key collisions
- Mitigates brute-force attacks

### 2. Request Hash
- SHA-256 hash of request payload stored with key
- Enables detection of request tampering (future validation)
- Currently used for consistency verification

### 3. Key Expiry
- 24-hour expiry prevents unbounded storage growth
- Keys cannot be reused after expiry window
- Aligns with PCI DSS data retention guidelines

### 4. Lock Semantics
- Atomic lock acquisition prevents TOCTOU (Time-of-check-time-of-use) issues
- Race condition detection via `ON CONFLICT DO NOTHING`

## Troubleshooting

### Issue: Frequent 409 Conflicts

**Cause**: High-frequency duplicate requests or slow payment processing.

**Solution**:
1. Increase client-side request deduplication window
2. Optimize payment gateway performance
3. Monitor lock acquisition times: `SELECT AVG(EXTRACT(EPOCH FROM (updated_at - created_at))) FROM idempotency_keys WHERE status = 'COMPLETED'`

### Issue: Memory Usage Growing

**Cause**: Expired keys not being cleaned up.

**Solution**:
1. Set up cron job to call `repo.deleteExpired()` daily
2. Monitor key count: `SELECT COUNT(*) FROM idempotency_keys WHERE expires_at > NOW()`

### Issue: Lost Cached Responses

**Cause**: Database connection issues during mark completion.

**Solution**:
1. Check database connection pool health
2. Verify network connectivity to database
3. Review error logs for database errors

## Related Specifications

- **A4.1**: Idempotency Key Strategy
- **A3**: Payment State Machine
- **A2**: Transaction Lifecycle
