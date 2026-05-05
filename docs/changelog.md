# Changelog

## 2026-05-05

### Transaction state machine

- Added a new `src/state-machine/` module with:
  - state constants
  - event constants
  - the full allowed transition map
  - pure helpers for transition checks
  - a DB-backed `transitionTransaction(...)` executor
- Added FSM error types in `src/errors/index.js`:
  - `TerminalStateError`
  - `ConcurrentModificationError`
- Added migration `migrations/011_update_transaction_state_log_audit.sql`

### Gateway contract

- Added `src/gateways/base.gateway.js` as the shared `PaymentGateway` abstract base
- Defined the adapter contract methods: `authorize()`, `capture()`, `refund()`, `void()`, and `verify()`
- Added unit tests to lock the base contract before implementing mock gateway adapters

### Razorpay adapter

- Added `src/gateways/razorpay.gateway.js` as a mock `RazorpayAdapter`
- Implemented deterministic simulation for `success`, `decline`, `timeout`, `5xx`, and `rate_limit`
- Added configurable delay support by gateway config or per-call override
- Added unit tests for normalized success, decline, error, and delay behavior

### Additional gateway adapters

- Added `src/gateways/mock.gateway.js` to share deterministic simulation behavior across mock adapters
- Added `src/gateways/stripe.gateway.js` as a mock `StripeAdapter`
- Added `src/gateways/payu.gateway.js` as a mock `PayUAdapter`
- Added `src/gateways/upi.gateway.js` as a mock `UPIAdapter` with collect-flow style authorization responses
- Added unit tests covering success, decline, retryable error, and delay behavior for the new adapters

### Gateway routing

- Added `src/services/routing.service.js` with the A3.2 multi-criteria scoring formula
- Added configurable routing weights and default gateway cost, health, and payment-method support metadata
- Added `src/gateways/circuit-breaker.js` with `CLOSED`, `OPEN`, and `HALF_OPEN` states
- Added `src/services/gateway-health-metrics.service.js` for sliding-window success-rate and p95 latency tracking
- Added routing and gateway-metrics repositories
- Added `GET` and `PUT` routing config handlers for `/api/v1/routing/config`
- Added `migrations/012_seed_gateway_routing_data.sql` with A3.4 historical gateway performance rows
- Added failover logic that skips unsupported/open gateways and routes to the next successful gateway within the configured timeout
- Added routing, circuit-breaker, health-metrics, API, and failover unit tests

### Repository extraction

- Added `src/repositories/transaction.repo.js` for transaction row locking and state updates
- Added `src/repositories/state-log.repo.js` for applied-transition lookup and immutable audit-log inserts
- Updated the FSM module to use repositories instead of inline SQL

### Transaction models

- Added `src/models/transaction.model.js` for transaction field normalization and required-field validation
- Added `src/models/transaction-state-log.model.js` for immutable audit-log records
- Updated repositories to convert DB rows and insert payloads through the model layer
- Kept `src/models/` and `src/repositories/` separate intentionally: models own application shape, validation, normalization, and immutability, while repositories own SQL, locking, persistence, and database column mapping

### Audit log support

- rejected transition logging
- actor tracking
- error code and message capture
- idempotency key storage
- unique applied-transition lookup and audit indexes
- gateway response PII sanitization before audit-log persistence

### Runtime behavior

- `transitionTransaction(...)` locks the transaction row with `SELECT ... FOR UPDATE`
- applied transitions are checked for idempotency using `(transaction_id, from_state, event)`
- valid transitions update `transactions.state` and write an `APPLIED` audit record
- invalid transitions write a `REJECTED` audit record with `to_state = null`, then throw a typed FSM error
- unexpected database failures roll back the transaction and surface the original error

### Verification

- Added Jest coverage for pure transition rules
- Added mocked integration-style tests for DB transaction flow
- Updated integration tests to assert repository interactions after the repository refactor
- Added gateway/FSM integration tests covering Razorpay, Stripe, PayU, and UPI outcome-to-transition behavior
- Added routing and circuit-breaker coverage for the A3.2 scoring formula, A3.4 data shape, sliding metrics, config API, and failover behavior
- Verified with `npm test`
