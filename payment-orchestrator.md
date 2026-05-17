# Payment Orchestrator

A robust payment orchestration platform that abstracts multiple payment gateways behind a single, unified API. This system ensures reliable, idempotent payment processing with deterministic state management across providers.

## What It Does

- **Unified Payment API** — Accept payments from a single endpoint that routes to multiple gateway providers (Stripe, PayU, Razorpay, UPI)
- **Multi-Gateway Support** — Automatically select the best gateway based on routing rules and availability
- **Idempotent Requests** — Prevent duplicate charges even if requests are retried
- **Webhook Processing** — Receive and deduplicate payment confirmations from gateways
- **State Auditing** — Track every state transition of a payment transaction
- **Health Monitoring** — Circuit breakers and health metrics for each gateway
- **Reconciliation** — Detect and report payment mismatches across systems

## Key Features

- **RESTful API** with comprehensive payment and routing endpoints
- **Deterministic State Machine** — Enforce valid payment state transitions
- **PostgreSQL + Redis** for persistence and distributed operations
- **Request Idempotency** — Prevent accidental duplicate charges
- **Webhook Deduplication** — Handle retried payment confirmations safely
- **Rate Limiting** — Protect API from abuse
- **Full Test Coverage** — Unit, integration, and end-to-end tests included

## Technology Stack

- **Runtime**: Node.js with Express
- **Database**: PostgreSQL
- **Cache**: Redis
- **Authentication**: API Key based
- **Logging**: Pino
- **Testing**: Jest

## Quick Start

```bash
# 1. Configure environment
cp .env.example .env
# Update DATABASE_URL, REDIS_URL, VALID_API_KEYS

# 2. Install and migrate
npm install
npm run migrate

# 3. Start server
npm run dev
```

Server runs on `http://localhost:3000`

## Architecture Overview

```
Request → Middleware (Auth, Idempotency, Rate Limit)
        → Controller (Validation)
        → Service (Business Logic)
        → State Machine (Enforce Transitions)
        → Gateway Adapter (Provider Integration)
        → Repository (Database Access)
```

## Core Modules

| Module | Purpose |
|--------|---------|
| **controllers/** | HTTP request handlers and response formatting |
| **services/** | Payment workflows, routing, reconciliation logic |
| **gateways/** | Payment provider adapters (Stripe, PayU, etc.) |
| **state-machine/** | Transaction state transitions and audit logging |
| **repositories/** | Database queries and persistence |
| **middleware/** | Auth, idempotency, rate limiting, error handling |
| **migrations/** | PostgreSQL schema and seed data |

## API Endpoints

- `POST /api/v1/payments` — Create a payment
- `GET /api/v1/payments/:id` — Retrieve payment details
- `POST /api/v1/webhooks` — Receive gateway callbacks
- `GET /api/v1/health` — System health status
- `POST /api/v1/reconciliation` — Trigger reconciliation job

All endpoints require `X-API-Key` header for authentication.

## Documentation

- [Full Architecture](docs/architecture.md)
- [API Specification](docs/api-specification.yaml)
- [Database Schema](docs/a4.2-database-schema.md)
- [State Machine](docs/state-machine.md)
- [Webhook Handling](docs/webhook-quick-start.md)
- [Idempotency Details](docs/idempotency.md)

## Testing

```bash
# Run all tests
npm test

# Watch mode
npm run test:watch

# Coverage report
npm test -- --coverage
```

## Development

This project follows clean architecture principles with clear separation of concerns between HTTP handling, business logic, state management, and data access layers.
