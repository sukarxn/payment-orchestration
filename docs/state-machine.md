# Transaction State Machine Specification

## 1. Overview

The Transaction State Machine (FSM) is the single source of truth for the lifecycle of a payment transaction.

It ensures:
- Only valid state transitions occur
- No financial inconsistencies (e.g., refund before capture)
- Deterministic behavior across retries, webhooks, and failures

Any invalid transition must be rejected with an `InvalidStateTransitionException`.

---

## 2. Core Principles

1. Deterministic transitions only
2. No direct state mutation outside FSM
3. All transitions must be logged in `transaction_state_log`
4. Idempotent transitions (safe for retries)
5. Gateway/webhook events must pass FSM validation

---

## 3. States

### Initial State
- **CREATED** — Transaction initialized

### Pre-Authorization
- **CREATED** — Transaction initialized
- **ROUTE_SELECTED** — Gateway selected

### Authorization Phase
- **AUTH_INITIATED** — Auth request sent
- **AUTHORISED** — Funds held successfully
- **AUTH_FAILED** — Declined by gateway
- **AUTH_TIMEOUT** — No response within timeout
- **AUTH_EXPIRED** — Hold expired

### Capture Phase
- **CAPTURE_INITIATED** — Capture request sent
- **CAPTURED** — Full amount captured
- **PARTIALLY_CAPTURED** — Partial capture
- **CAPTURE_FAILED** — Capture attempt failed

### Refund Phase
- **REFUND_INITIATED** — Refund requested
- **REFUNDED** — Full refund complete
- **PARTIALLY_REFUNDED** — Partial refund
- **REFUND_FAILED** — Refund failed

### Void Phase
- **VOID_INITIATED** — Void requested
- **VOIDED** — Authorization voided

### Settlement Phase
- **SETTLED** — Settlement confirmed

### Terminal States
- **FAILED** — Irrecoverable failure
- **ABANDONED** — User dropped payment

---

## 4. Events

| Event | Description |
|-------|-------------|
| CREATE_PAYMENT | New transaction created |
| SELECT_ROUTE | Gateway selected |
| AUTH_REQUESTED | Auth API call initiated |
| AUTH_SUCCESS | Gateway auth success |
| AUTH_FAILURE | Gateway declined |
| AUTH_TIMEOUT | No response from gateway |
| CAPTURE_REQUESTED | Capture initiated |
| CAPTURE_SUCCESS | Capture successful |
| CAPTURE_PARTIAL | Partial capture |
| CAPTURE_FAILURE | Capture failed |
| REFUND_REQUESTED | Refund initiated |
| REFUND_SUCCESS | Refund completed |
| REFUND_PARTIAL | Partial refund |
| REFUND_FAILURE | Refund failed |
| VOID_REQUESTED | Void initiated |
| VOID_SUCCESS | Void successful |
| AUTH_EXPIRE | Auth expired |
| SETTLEMENT_CONFIRMED | Settlement received |
| RETRY_ROUTE | Retry with new gateway |
| ABANDON | User abandoned |

---

## 5. Valid Transitions

### From CREATED
- → **ROUTE_SELECTED** (SELECT_ROUTE)
- → **ABANDONED** (ABANDON)

### From ROUTE_SELECTED
- → **AUTH_INITIATED** (AUTH_REQUESTED)
- → **FAILED** (ROUTE_FAILED)

### From AUTH_INITIATED
- → **AUTHORISED** (AUTH_SUCCESS)
- → **AUTH_FAILED** (AUTH_FAILURE)
- → **AUTH_TIMEOUT** (AUTH_TIMEOUT)

### From AUTH_FAILED
- → **ROUTE_SELECTED** (RETRY_ROUTE)
- → **FAILED** (MAX_RETRIES)

### From AUTH_TIMEOUT
- → **ROUTE_SELECTED** (RETRY_ROUTE)
- → **FAILED** (MAX_RETRIES)

### From AUTHORISED
- → **CAPTURE_INITIATED** (CAPTURE_REQUESTED)
- → **VOID_INITIATED** (VOID_REQUESTED)
- → **AUTH_EXPIRED** (AUTH_EXPIRE)

### From CAPTURE_INITIATED
- → **CAPTURED** (CAPTURE_SUCCESS)
- → **PARTIALLY_CAPTURED** (CAPTURE_PARTIAL)
- → **CAPTURE_FAILED** (CAPTURE_FAILURE)

### From CAPTURE_FAILED
- → **CAPTURE_INITIATED** (RETRY_CAPTURE)
- → **VOID_INITIATED** (VOID_REQUESTED)

### From CAPTURED
- → **REFUND_INITIATED** (REFUND_REQUESTED)
- → **SETTLED** (SETTLEMENT_CONFIRMED)

### From PARTIALLY_CAPTURED
- → **CAPTURE_INITIATED** (REMAINING_CAPTURE)
- → **REFUND_INITIATED** (REFUND_REQUESTED)
- → **SETTLED** (SETTLEMENT_CONFIRMED)

### From REFUND_INITIATED
- → **REFUNDED** (REFUND_SUCCESS)
- → **PARTIALLY_REFUNDED** (REFUND_PARTIAL)
- → **REFUND_FAILED** (REFUND_FAILURE)

### From VOID_INITIATED
- → **VOIDED** (VOID_SUCCESS)

### Terminal States (No Outgoing Transitions)
- **FAILED** — No further transitions
- **REFUNDED** — No further transitions
- **VOIDED** — No further transitions
- **ABANDONED** — No further transitions

---

## 6. Transition Rules

### Rule 1: Strict Validation

A transition is only allowed if the pair `(current_state, event)` exists in the allowed transitions map.

### Rule 2: Idempotency

- Repeated events should NOT create duplicate transitions
- The same transition should be safely re-applied without side effects

### Rule 3: Audit Logging (MANDATORY)

Every transition must create a record in `transaction_state_log`:

```
transaction_id    — UUID of the transaction
from_state        — Previous state
to_state          — New state
event             — Event that triggered the transition
timestamp         — When the transition occurred
```

### Rule 4: Concurrency Safety

State transitions must be protected via database locking using `SELECT FOR UPDATE` on the transactions table row before modifying state.

### Rule 5: Gateway/Webhook Validation

Before applying a webhook event:
1. Validate the current state is compatible with the event
2. Reject invalid transitions
3. Log the rejection

---

## 7. Invalid Transition Handling

If an invalid transition is attempted:

1. Reject the operation immediately
2. Log the rejected transition in audit logs
3. Return an `InvalidStateTransitionException` error to the caller

Example:
```
Cannot transition from REFUNDED to CAPTURED
Current state: REFUNDED (terminal)
Event: CAPTURE_SUCCESS
```

---

## 8. Example Flows

### Successful Payment Flow

```
CREATED
  → ROUTE_SELECTED
  → AUTH_INITIATED
  → AUTHORISED
  → CAPTURE_INITIATED
  → CAPTURED
  → SETTLED
```

### Retry After Auth Failure

```
AUTH_FAILED
  → ROUTE_SELECTED (retry with different gateway)
  → AUTH_INITIATED
  → AUTHORISED
  → CAPTURE_INITIATED
  → CAPTURED
  → SETTLED
```

### Refund Flow

```
CAPTURED
  → REFUND_INITIATED
  → REFUNDED
```

### Partial Capture with Subsequent Refund

```
AUTHORISED
  → CAPTURE_INITIATED
  → PARTIALLY_CAPTURED
  → REFUND_INITIATED (refund the partial amount)
  → REFUNDED
```

---

## 9. Design Guarantees

This FSM guarantees:

- No double charges (transitions only move forward through authorization and capture)
- No refund before capture (REFUND_INITIATED requires CAPTURED or PARTIALLY_CAPTURED state)
- No invalid state jumps (all transitions strictly defined)
- Full audit traceability (every transition is logged)
- Deterministic behavior under concurrency (database locking ensures consistency)

---

## 10. Implementation Notes

- The FSM must be implemented as a centralized service or module
- No direct updates to `transactions.state` column outside the FSM
- All state updates must be routed through the FSM transition function
- Transition logic must have comprehensive unit tests covering all valid and invalid transitions
- Each transition should be atomic with its corresponding audit log entry

---

## 11. Critical Requirements

### No Financial Inconsistencies

The FSM prevents scenarios like:
- Refunding an authorization that was never captured
- Capturing funds twice
- Transitioning to SETTLED without capture

### Webhooks Must Validate Before Applying

When a gateway webhook arrives:
1. Parse the event
2. Check if transition is valid for current state
3. Apply FSM transition
4. Update transaction in database atomically with state log entry
5. Return success or failure to webhook handler

### Retry Safety

If a client retries the same request (same Idempotency-Key):
1. Check if this exact transition was already applied
2. Return the cached response without applying again
3. Do not create duplicate state log entries
Good move — this document is one of the most important artifacts in your project. If this is vague or incomplete, your implementation will break under test scenarios.

Below is a production-grade docs/state-machine.md you can directly use (or tweak). It aligns with the required states, transitions, and constraints from your doc  ￼.

⸻

:::writing{variant=“standard” id=“48291”}

Transaction State Machine Specification

1. Overview

The Transaction State Machine (FSM) is the single source of truth for the lifecycle of a payment transaction.

It ensures:
	•	Only valid state transitions occur
	•	No financial inconsistencies (e.g., refund before capture)
	•	Deterministic behavior across retries, webhooks, and failures

Any invalid transition must be rejected with:

InvalidStateTransitionException


⸻

2. Core Principles
	1.	Deterministic transitions only
	2.	No direct state mutation outside FSM
	3.	All transitions must be logged in transaction_state_log
	4.	Idempotent transitions (safe for retries)
	5.	Gateway/webhook events must pass FSM validation

⸻

3. States

Initial State
	•	CREATED

⸻

Pre-Authorization
	•	CREATED – Transaction initialized
	•	ROUTE_SELECTED – Gateway selected

⸻

Authorization Phase
	•	AUTH_INITIATED – Auth request sent
	•	AUTHORISED – Funds held successfully
	•	AUTH_FAILED – Declined by gateway
	•	AUTH_TIMEOUT – No response within timeout
	•	AUTH_EXPIRED – Hold expired

⸻

Capture Phase
	•	CAPTURE_INITIATED – Capture request sent
	•	CAPTURED – Full amount captured
	•	PARTIALLY_CAPTURED – Partial capture
	•	CAPTURE_FAILED – Capture attempt failed

⸻

Refund Phase
	•	REFUND_INITIATED – Refund requested
	•	REFUNDED – Full refund complete
	•	PARTIALLY_REFUNDED – Partial refund
	•	REFUND_FAILED – Refund failed

⸻

Void Phase
	•	VOID_INITIATED – Void requested
	•	VOIDED – Authorization voided

⸻

Settlement Phase
	•	SETTLED – Settlement confirmed

⸻

Terminal States
	•	FAILED – Irrecoverable failure
	•	ABANDONED – User dropped payment

⸻

4. Events

Event	Description
CREATE_PAYMENT	New transaction created
SELECT_ROUTE	Gateway selected
AUTH_REQUESTED	Auth API call initiated
AUTH_SUCCESS	Gateway auth success
AUTH_FAILURE	Gateway declined
AUTH_TIMEOUT	No response from gateway
CAPTURE_REQUESTED	Capture initiated
CAPTURE_SUCCESS	Capture successful
CAPTURE_PARTIAL	Partial capture
CAPTURE_FAILURE	Capture failed
REFUND_REQUESTED	Refund initiated
REFUND_SUCCESS	Refund completed
REFUND_PARTIAL	Partial refund
REFUND_FAILURE	Refund failed
VOID_REQUESTED	Void initiated
VOID_SUCCESS	Void successful
AUTH_EXPIRE	Auth expired
SETTLEMENT_CONFIRMED	Settlement received
RETRY_ROUTE	Retry with new gateway
ABANDON	User abandoned


⸻

5. Valid Transitions

From CREATED
	•	→ ROUTE_SELECTED (SELECT_ROUTE)
	•	→ ABANDONED (ABANDON)

⸻

From ROUTE_SELECTED
	•	→ AUTH_INITIATED (AUTH_REQUESTED)
	•	→ FAILED (ROUTE_FAILED)

⸻

From AUTH_INITIATED
	•	→ AUTHORISED (AUTH_SUCCESS)
	•	→ AUTH_FAILED (AUTH_FAILURE)
	•	→ AUTH_TIMEOUT (AUTH_TIMEOUT)

⸻

From AUTH_FAILED
	•	→ ROUTE_SELECTED (RETRY_ROUTE)
	•	→ FAILED (MAX_RETRIES)

⸻

From AUTH_TIMEOUT
	•	→ ROUTE_SELECTED (RETRY_ROUTE)
	•	→ FAILED (MAX_RETRIES)

⸻

From AUTHORISED
	•	→ CAPTURE_INITIATED (CAPTURE_REQUESTED)
	•	→ VOID_INITIATED (VOID_REQUESTED)
	•	→ AUTH_EXPIRED (AUTH_EXPIRE)

⸻

From CAPTURE_INITIATED
	•	→ CAPTURED (CAPTURE_SUCCESS)
	•	→ PARTIALLY_CAPTURED (CAPTURE_PARTIAL)
	•	→ CAPTURE_FAILED (CAPTURE_FAILURE)

⸻

From CAPTURE_FAILED
	•	→ CAPTURE_INITIATED (RETRY_CAPTURE)
	•	→ VOID_INITIATED (VOID_REQUESTED)

⸻

From CAPTURED
	•	→ REFUND_INITIATED (REFUND_REQUESTED)
	•	→ SETTLED (SETTLEMENT_CONFIRMED)

⸻

From PARTIALLY_CAPTURED
	•	→ CAPTURE_INITIATED (REMAINING_CAPTURE)
	•	→ REFUND_INITIATED (REFUND_REQUESTED)
	•	→ SETTLED (SETTLEMENT_CONFIRMED)

⸻

From REFUND_INITIATED
	•	→ REFUNDED (REFUND_SUCCESS)
	•	→ PARTIALLY_REFUNDED (REFUND_PARTIAL)
	•	→ REFUND_FAILED (REFUND_FAILURE)

⸻

From VOID_INITIATED
	•	→ VOIDED (VOID_SUCCESS)

⸻

Terminal States (No Outgoing Transitions)
	•	FAILED
	•	REFUNDED
	•	VOIDED
	•	ABANDONED

⸻

6. Transition Rules

Rule 1: Strict Validation

A transition is only allowed if:

(current_state, event) ∈ allowed_transitions


⸻

Rule 2: Idempotency
	•	Repeated events should NOT create duplicate transitions
	•	Same transition should be safely re-applied

⸻

Rule 3: Audit Logging (MANDATORY)

Every transition must create a record:

transaction_state_log:
- transaction_id
- from_state
- to_state
- event
- timestamp


⸻

Rule 4: Concurrency Safety
	•	State transitions must be protected via DB locking
	•	Use:
	•	SELECT FOR UPDATE (preferred)

⸻

Rule 5: Gateway/Webhook Validation

Before applying webhook:
	•	Validate state compatibility
	•	Reject invalid transitions

⸻

7. Invalid Transition Handling

If an invalid transition is attempted:
	1.	Reject the operation
	2.	Log audit event:

REJECTED_TRANSITION


	3.	Return error:

InvalidStateTransitionException



⸻

8. Example Flow

Successful Payment

CREATED
→ ROUTE_SELECTED
→ AUTH_INITIATED
→ AUTHORISED
→ CAPTURE_INITIATED
→ CAPTURED
→ SETTLED


⸻

Retry Flow

AUTH_FAILED
→ ROUTE_SELECTED
→ AUTH_INITIATED
→ AUTHORISED


⸻

Refund Flow

CAPTURED
→ REFUND_INITIATED
→ REFUNDED


⸻

9. Design Guarantees

This FSM guarantees:
	•	No double charges
	•	No refund before capture
	•	No invalid state jumps
	•	Full audit traceability
	•	Deterministic behavior under concurrency

⸻

10. Implementation Notes
	•	FSM must be implemented as a centralized service/module
	•	No direct DB updates to transactions.state
	•	All updates must go through FSM logic
	•	Transition logic must be unit-tested

