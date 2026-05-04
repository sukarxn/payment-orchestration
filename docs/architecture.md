# Architecture Overview

## Purpose

This system is a payment orchestration layer that coordinates payment requests across multiple gateways, keeps transaction state deterministic, and provides a single source of truth for payment lifecycle changes.

The design is intentionally layered so HTTP handling, business logic, state transitions, and data access stay isolated from each other.

## System Components

### 1. API Layer

- `src/server.js` boots the HTTP server and handles graceful shutdown.
- `src/app.js` creates the Express application and registers middleware and routes.
- `src/routes/` contains route definitions that map HTTP paths to controllers.
- `src/middleware/` contains cross-cutting concerns such as auth, request IDs, idempotency, rate limiting, and error handling.

### 2. Controller Layer

Controllers receive HTTP requests, validate and normalize input, call the appropriate service, and return a response. They should not contain business rules or SQL.

### 3. Service Layer

Services contain the application workflows:

- Payment orchestration
- Gateway routing and retry logic
- Idempotency handling
- Webhook processing
- Reconciliation jobs

This is where business decisions live.

### 4. State Machine Layer

The transaction state machine is the authoritative model for payment lifecycle changes. It enforces valid transitions, blocks illegal state changes, and records every transition in the audit log.

### 5. Gateway Layer

Gateway adapters isolate each provider behind a shared interface. This allows the system to support multiple processors such as Razorpay, Stripe, PayU, or UPI integrations without leaking provider-specific behavior into services.

### 6. Repository Layer

Repositories encapsulate SQL queries and database interaction. They are responsible for reading and writing application data, but they do not decide business behavior.

### 7. Infrastructure Layer

- `src/config/index.js` validates environment variables and exposes typed runtime config.
- `src/config/database.js` creates the PostgreSQL pool.
- `src/config/redis.js` creates the Redis client.
- `src/utils/` contains shared helpers such as logging, crypto, and amount conversion.
- `src/errors/` contains the shared error hierarchy.

## Data Flow

### Payment Request Flow

1. A client sends a payment request to the API.
2. Middleware assigns a request ID, checks authentication, rate limits, and applies idempotency controls.
3. The controller validates the request and forwards it to the payment service.
4. The payment service selects a gateway using routing rules and consults the state machine before changing transaction state.
5. The selected gateway adapter performs the provider-specific API call.
6. The repository layer persists the transaction update and the state transition log.
7. The API returns a normalized success or failure response.

### Webhook Flow

1. A gateway sends a webhook to the public webhook endpoint.
2. The webhook handler verifies the gateway signature.
3. Duplicate webhook events are filtered using idempotency or processed-event tracking.
4. The webhook service applies the event through the state machine.
5. The repository layer stores the resulting transaction state and audit log entry.

### Reconciliation Flow

1. A scheduled job scans for stale or incomplete transactions.
2. The reconciliation service compares local state with gateway state.
3. Any mismatch is resolved through the state machine and persisted through repositories.
4. Reconciliation activity is recorded for auditability.

## Technology Choices

### Runtime

- **Node.js 20+** for the application runtime.
- **Express** for the HTTP server and middleware pipeline.

### Persistence

- **PostgreSQL** for transactional storage, audit history, routing rules, and reconciliation records.
- **pg** for database access with a connection pool.

### Caching and Coordination

- **Redis** for idempotency keys, request coordination, retry protection, and rate limiting.
- **ioredis** as the Redis client.

### Security and Validation

- **jsonwebtoken** for JWT-based authentication.
- **joi** for environment and input validation.
- Shared crypto helpers for webhook signature checks.

### Observability

- **pino** for structured logging.
- Request IDs are attached to each request for traceability.

### Background Jobs

- **node-cron** for reconciliation and scheduled checks.

### Testing

- **jest** for unit and integration tests.
- **supertest** for HTTP-level route verification.

## Architectural Rules

- Routes should stay thin and only connect HTTP paths to controllers.
- Controllers should not contain SQL or gateway logic.
- Services should own business workflows and orchestration.
- Repositories should contain only persistence logic.
- The state machine should be the only place that decides whether a transaction can move between states.
- Gateway-specific logic should stay inside adapter classes.

## Expected Benefits

- Clear separation of concerns
- Easier testing at each layer
- Easier addition of new gateways
- Deterministic transaction handling
- Strong auditability for payment and webhook events
