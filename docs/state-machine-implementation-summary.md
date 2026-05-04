# Transaction State Machine Implementation Summary

## What was added

- A new `src/state-machine/` module with:
  - state constants
  - event constants
  - the full allowed transition map
  - pure helpers for transition checks
  - a DB-backed `transitionTransaction(...)` executor
- New FSM error types in `src/errors/index.js`:
  - `TerminalStateError`
  - `ConcurrentModificationError`
- A new additive migration:
  - `migrations/011_update_transaction_state_log_audit.sql`

## Runtime behavior

- `transitionTransaction(...)` locks the transaction row with `SELECT ... FOR UPDATE`
- applied transitions are checked for idempotency using `(transaction_id, from_state, event)`
- valid transitions update `transactions.state` and write an `APPLIED` audit record
- invalid transitions write a `REJECTED` audit record with `to_state = null`, then throw a typed FSM error
- unexpected database failures roll back the transaction and surface the original error

## Audit log changes

The migration updates `transaction_state_log` so the FSM can support:

- rejected transition logging
- actor tracking
- error code and message capture
- idempotency key storage
- unique applied-transition lookup and audit indexes

## Verification

- Added Jest coverage for pure transition rules
- Added mocked integration-style tests for DB transaction flow
- Verified with `npm test`
