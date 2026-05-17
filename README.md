# Payment Orchestration Backend

A robust, production-ready payment orchestration platform that abstracts multiple payment gateways behind a single, unified API. This system ensures reliable, idempotent payment processing with deterministic state management across multiple providers.

## Table of Contents

- [Overview](#overview)
- [Architecture](#architecture)
- [Technology Stack](#technology-stack)
- [Quick Start](#quick-start)
- [Setup Instructions](#setup-instructions)
- [Configuration](#configuration)
- [Running the Server](#running-the-server)
- [API Endpoints](#api-endpoints)
- [Key Concepts](#key-concepts)
- [Project Structure](#project-structure)
- [Development](#development)
- [Testing](#testing)
- [Deployment](#deployment)

---

## Overview

The Payment Orchestration backend provides a central hub for payment processing that:

- **Abstracts multiple payment gateways** — Route payments through Stripe, Razorpay, PayU, UPI, or any custom provider
- **Prevents duplicate charges** — Idempotent request handling ensures safety on retries
- **Maintains transaction history** — Every state change is audited and logged
- **Handles webhooks reliably** — Deduplicates webhook events and processes them deterministically
- **Provides reconciliation** — Detects and reconciles payment mismatches across gateways
- **Protects against outages** — Circuit breaker pattern with fallback routing
- **Offers comprehensive monitoring** — Health metrics, structured logging, and observability

## Architecture

### Layered Design

The system follows a strict layered architecture where each layer has a single responsibility:

```
┌──────────────────────────────────────────────────────┐
│            API Layer (HTTP Server)                    │
│         Express routes and middleware                │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│         Middleware Pipeline                          │
│  Auth │ Request ID │ Idempotency │ Rate Limit │ ...  │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│         Controller Layer                             │
│      HTTP request validation & routing               │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│         Service Layer (Business Logic)               │
│  Payment workflows, gateway routing, reconciliation  │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│         State Machine Layer                          │
│  Transaction state transitions & audit logging      │
└──┬──────────────────┬──────────────────┬────────────┘
   │                  │                  │
   ▼                  ▼                  ▼
Gateway          Repository            Utils
Adapters         Layer                 & Models
```

### Key Design Patterns

1. **Repository Pattern** — All database queries isolated in repositories
2. **Service Layer Pattern** — Business logic separated from HTTP concerns
3. **State Machine Pattern** — Deterministic transaction lifecycle management
4. **Adapter Pattern** — Gateway providers abstracted behind a common interface
5. **Idempotency Pattern** — Prevents duplicate charges from retried requests
6. **Circuit Breaker Pattern** — Graceful degradation when gateways fail

## Technology Stack

### Core

- **Node.js 20+** — Runtime environment
- **Express.js 5.x** — HTTP server and middleware framework

### Persistence

- **PostgreSQL 16** — Primary data store with transactional guarantees
- **Redis 7** — Distributed caching, idempotency, rate limiting
- **pg** — PostgreSQL driver with connection pooling
- **ioredis** — Redis client library

### Security & Validation

- **JWT (jsonwebtoken)** — Authentication and authorization
- **Joi** — Request schema validation
- **Crypto (Node.js built-in)** — HMAC webhook signature verification

### Utilities

- **Pino** — Structured logging with JSON output
- **node-cron** — Background job scheduling
- **uuid** — Request and transaction IDs
- **express-rate-limit** — API rate limiting

### Testing

- **Jest** — Unit and integration testing
- **Supertest** — HTTP API testing

---

## Quick Start

### Prerequisites

- Node.js 20+ and npm 10+
- Docker and Docker Compose (for PostgreSQL and Redis)
- Git

### 1. Clone and Install

```bash
git clone <repository-url>
cd payment-orchestration
npm install
```

### 2. Start Dependencies

```bash
docker-compose up -d
```

This starts PostgreSQL and Redis in the background.

### 3. Configure Environment

```bash
cp .env.example .env
```

Edit `.env` with your configuration (see [Configuration](#configuration) below).

### 4. Run Migrations

```bash
npm run migrate
```

This creates all database tables and seeds initial data.

### 5. Start Server

```bash
# Development with hot reload
npm run dev

# Production mode
npm start
```

Server runs on `http://localhost:3000`

### 6. Verify Installation

```bash
curl http://localhost:3000/api/v1/health
```

---

## Setup Instructions

### Detailed Installation Steps

#### Step 1: Verify Prerequisites

```bash
node --version    # Should be v20 or higher
npm --version     # Should be v10 or higher
docker --version  # Should be v20 or higher
docker-compose --version
```

#### Step 2: Clone Repository

```bash
git clone <repository-url>
cd payment-orchestration
```

#### Step 3: Install Dependencies

```bash
npm install
```

This installs all production and development dependencies listed in `package.json`.

#### Step 4: Start Docker Services

```bash
docker-compose up -d
```

Verify services are running:

```bash
docker ps
```

You should see `postgres:16-alpine` and `redis:7-alpine` containers running.

#### Step 5: Setup Environment Variables

Create `.env` file from template:

```bash
cp .env.example .env
```

Edit `.env` with your values (see [Configuration](#configuration)).

#### Step 6: Run Database Migrations

```bash
npm run migrate
```

This creates all tables, indexes, and seed data. Output should show:

```
Migration 001_create_transactions.sql ... ✓
Migration 002_create_transaction_state_log.sql ... ✓
...
All migrations completed successfully
```

#### Step 7: Start the Server

Development mode with auto-reload:
```bash
npm run dev
```

Production mode:
```bash
npm start
```

Expected output:
```
[INFO] Payment Orchestration API listening on port 3000
```

#### Step 8: Test the Setup

```bash
curl -X GET http://localhost:3000/api/v1/health
```

Response should be:
```json
{
  "success": true,
  "data": {
    "status": "healthy",
    "database": "connected",
    "redis": "connected"
  }
}
```

---

## Configuration

### Environment Variables

Create a `.env` file in the project root with the following variables:

```bash
# ============ Server ============
NODE_ENV=development          # development or production
PORT=3000                     # HTTP server port

# ============ Database ============
DATABASE_URL=postgresql://pguser:pgpassword@localhost:5432/payment_orchestration

# ============ Redis ============
REDIS_URL=redis://localhost:6379

# ============ Authentication ============
# Comma-separated list of valid API keys for authentication
VALID_API_KEYS=test-api-key-12345,prod-key-xyz789

# JWT secret for token signing (generate with: openssl rand -base64 32)
JWT_SECRET=your-jwt-secret-here

# ============ Gateway Credentials ============
# These should be encrypted or stored in a secrets manager in production
STRIPE_API_KEY=sk_test_...
RAZORPAY_KEY_ID=rzp_test_...
RAZORPAY_KEY_SECRET=...
PAYU_MERCHANT_ID=...
PAYU_MERCHANT_KEY=...

# ============ Logging ============
LOG_LEVEL=info                # trace, debug, info, warn, error, fatal

# ============ Features ============
RATE_LIMIT_WINDOW_MS=900000   # 15 minutes
RATE_LIMIT_MAX_REQUESTS=1000  # requests per window per key
IDEMPOTENCY_KEY_EXPIRY_HOURS=24

# ============ Circuit Breaker ============
CIRCUIT_BREAKER_FAILURE_THRESHOLD=5
CIRCUIT_BREAKER_RESET_TIMEOUT_MS=60000  # 1 minute
```

### .env.example Template

A `.env.example` file with all required variables is included in the repository:

```bash
cat .env.example
```

Copy and customize for your environment:

```bash
cp .env.example .env
# Edit .env with your values
```

---

## Running the Server

### Development Mode

With automatic restart on file changes:

```bash
npm run dev
```

Features:
- Hot reloading with Nodemon
- Verbose logging
- Development error responses with stack traces

### Production Mode

Optimized for deployment:

```bash
npm start
```

### Stop the Server

Press `Ctrl+C` in the terminal, or send SIGTERM signal:

```bash
kill <process-id>
```

The server gracefully shuts down, completing in-flight requests before exiting.

### Logs

View structured logs:

```bash
# Development (pretty-printed)
npm run dev 2>&1 | grep -i "payment\|error"

# Production (JSON format)
npm start | jq .
```

---

## API Endpoints

### Authentication

All protected endpoints require the `X-API-Key` header:

```bash
curl -H "X-API-Key: test-api-key-12345" http://localhost:3000/api/v1/payments
```

### Payment Endpoints

#### Create Payment

```bash
POST /api/v1/payments
```

**Request:**
```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "X-API-Key: test-api-key-12345" \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: unique-request-id-123" \
  -d '{
    "merchantId": "merchant_123",
    "merchantOrderId": "order_abc_001",
    "amountPaise": 100000,
    "currency": "INR",
    "paymentMethod": "CARD"
  }'
```

**Response (Success):**
```json
{
  "success": true,
  "data": {
    "id": "payment-uuid-here",
    "state": "AUTHORIZED",
    "merchantOrderId": "order_abc_001",
    "amountPaise": 100000,
    "currency": "INR",
    "gatewayId": "stripe",
    "gatewayTransactionId": "ch_1234567890",
    "createdAt": "2026-05-17T10:30:00Z"
  },
  "requestId": "550e8400-e29b-41d4-a716-446655440000"
}
```

#### Get Payment

```bash
GET /api/v1/payments/:id
```

#### List Payments

```bash
GET /api/v1/payments?limit=10&offset=0
```

### Webhook Endpoint

#### Receive Gateway Webhook

```bash
POST /api/v1/webhooks
```

**Note:** Webhooks must include the gateway's HMAC signature in the `X-Webhook-Signature` header. The signature is verified before processing.

### Gateway Management

#### Get Gateway Status

```bash
GET /api/v1/gateways/:id/status
```

#### List Gateways

```bash
GET /api/v1/gateways
```

### Routing Configuration

#### Create Routing Rule

```bash
POST /api/v1/routing
```

#### List Routing Rules

```bash
GET /api/v1/routing
```

### Reconciliation

#### Trigger Reconciliation

```bash
POST /api/v1/reconciliation
```

#### Get Reconciliation History

```bash
GET /api/v1/reconciliation
```

### System Health

#### Health Check

```bash
GET /api/v1/health
```

No authentication required. Returns status of database, Redis, and gateways.

### Standard Response Format

**Success (2xx):**
```json
{
  "success": true,
  "data": { /* resource data */ },
  "requestId": "uuid-here"
}
```

**Error (4xx/5xx):**
```json
{
  "success": false,
  "error": {
    "code": "ERROR_CODE",
    "message": "Human-readable message",
    "details": { /* additional context */ }
  },
  "requestId": "uuid-here"
}
```

---

## Key Concepts

### Idempotency

Prevents duplicate charges when requests are retried. Include an `Idempotency-Key` header with a unique value:

```bash
curl -X POST http://localhost:3000/api/v1/payments \
  -H "Idempotency-Key: order-123-v1" \
  -d '{ ... }'
```

If the same key is sent within 24 hours, the cached response is returned instead of processing the payment again.

### Transaction States

A payment transitions through the following states:

- **CREATED** — Initial state, request received
- **PENDING** — Awaiting gateway response
- **AUTHORIZED** — Gateway approved, funds reserved
- **SETTLED** — Funds captured successfully
- **FAILED** — Payment failed, no funds taken
- **REFUNDED** — Payment refunded to customer
- **CANCELLED** — Payment manually cancelled

The state machine enforces which transitions are valid and logs every transition.

### Gateway Routing

The system automatically selects the best gateway based on:

1. **Routing rules** — Priority and payment method matching
2. **Gateway health** — Success rate and response time metrics
3. **Circuit breaker** — Avoids gateways that are failing

### Webhook Deduplication

Gateways sometimes retry webhooks. The system tracks processed webhook events to prevent duplicate processing:

- Webhook signature verified against gateway secret
- Event is checked against processed event log
- Duplicate events are acknowledged but not reprocessed

---

## Project Structure

```
payment-orchestration/
├── .env.example              # Environment variables template
├── .env                      # Local configuration (gitignored)
├── docker-compose.yml        # PostgreSQL + Redis services
├── package.json              # Dependencies and scripts
├── jest.config.js            # Test configuration
│
├── scripts/
│   └── migrate.js            # Database migration runner
│
├── src/
│   ├── server.js             # HTTP server entry point
│   ├── app.js                # Express app setup
│   │
│   ├── config/               # Configuration
│   │   ├── index.js          # Environment validation
│   │   ├── database.js       # PostgreSQL pool
│   │   └── redis.js          # Redis client
│   │
│   ├── routes/               # Route definitions
│   │   ├── payments.js
│   │   ├── webhooks.js
│   │   ├── gateways.js
│   │   ├── routing.js
│   │   ├── reconciliation.js
│   │   └── health.js
│   │
│   ├── controllers/          # HTTP request handlers
│   │   ├── payment.controller.js
│   │   ├── webhook.controller.js
│   │   ├── gateway.controller.js
│   │   ├── routing.controller.js
│   │   ├── reconciliation.controller.js
│   │   └── health.controller.js
│   │
│   ├── services/             # Business logic
│   │   ├── idempotency.service.js
│   │   ├── routing.service.js
│   │   ├── gateway-health-metrics.service.js
│   │   ├── webhook-signature-verifier.service.js
│   │   ├── webhook-dedup.service.js
│   │   ├── webhook-queue.service.js
│   │   ├── webhook-event-processor.js
│   │   ├── reconciliation-engine.service.js
│   │   └── idempotency-cleanup.service.js
│   │
│   ├── gateways/             # Payment provider adapters
│   │   ├── base.gateway.js   # Abstract interface
│   │   ├── stripe.gateway.js
│   │   ├── razorpay.gateway.js
│   │   ├── payu.gateway.js
│   │   ├── upi.gateway.js
│   │   ├── mock.gateway.js
│   │   └── circuit-breaker.js
│   │
│   ├── repositories/         # Data access layer
│   │   ├── transaction.repo.js
│   │   ├── state-log.repo.js
│   │   ├── idempotency.repo.js
│   │   ├── webhook-dedup.repo.js
│   │   ├── gateway-metrics.repo.js
│   │   └── routing-config.repo.js
│   │
│   ├── state-machine/        # Transaction lifecycle
│   │   └── (state transition logic)
│   │
│   ├── middleware/           # Express middleware
│   │   ├── auth.js
│   │   ├── request-id.js
│   │   ├── idempotency.js
│   │   ├── rate-limiter.js
│   │   ├── validate.js
│   │   ├── webhook-signature.js
│   │   └── error-handler.js
│   │
│   ├── models/               # Data models
│   │   └── (entity definitions)
│   │
│   ├── errors/               # Error classes
│   │   └── (custom error hierarchy)
│   │
│   ├── utils/                # Shared utilities
│   │   ├── logger.js         # Structured logging
│   │   ├── crypto.js         # Cryptographic utilities
│   │   ├── amount.js         # Currency conversion
│   │   ├── gateway-error-translator.js
│   │   └── pii-sanitizer.js
│   │
│   ├── jobs/                 # Background jobs
│   │   └── idempotency-cleanup.js
│   │
│   └── validation/           # Input schemas
│       └── (Joi schemas)
│
├── migrations/               # Database schema
│   ├── 001_create_transactions.sql
│   ├── 002_create_transaction_state_log.sql
│   ├── 003_create_gateway_routes.sql
│   ├── 004_create_idempotency_keys.sql
│   ├── 005_create_processed_webhook_events.sql
│   ├── 006_create_gateway_health_metrics.sql
│   ├── 007_create_reconciliation_log.sql
│   ├── 008_create_refunds.sql
│   ├── 009_create_gateway_config.sql
│   ├── 010_create_routing_config.sql
│   └── ... (more migrations)
│
├── tests/                    # Test suites
│   ├── unit/                 # Unit tests
│   ├── integration/          # Integration tests
│   ├── e2e/                  # End-to-end tests
│   └── fixtures/             # Test data and mocks
│
└── docs/                     # Documentation
    ├── architecture.md       # Detailed architecture
    ├── api-specification.yaml
    ├── setup.md
    ├── state-machine.md
    ├── webhook-quick-start.md
    ├── idempotency.md
    └── ... (more docs)
```

---

## Development

### Code Style

The project uses consistent code style:

- ES6+ JavaScript
- Descriptive variable and function names
- Comments for complex logic
- Error handling on all async operations

### Adding a New Endpoint

1. **Create a route** in `src/routes/`
2. **Create a controller** in `src/controllers/` to handle HTTP
3. **Create a service** in `src/services/` with business logic
4. **Create repositories** in `src/repositories/` for data access
5. **Add validation** in `src/validation/` if needed
6. **Add tests** in `tests/`

Example flow:
```
Request → Route → Controller → Service → Repository → Database
```

### Database Changes

To modify the database schema:

1. Create a new migration file in `migrations/`
2. Follow the naming convention: `NNN_description.sql`
3. Run migrations:
   ```bash
   npm run migrate
   ```

Migrations are applied in order and tracked in the `_prisma_migrations` table.

### Adding a New Payment Gateway

1. Create a new gateway adapter in `src/gateways/name.gateway.js`
2. Extend `base.gateway.js` interface
3. Implement required methods: `authorize()`, `capture()`, `refund()`, etc.
4. Add gateway credentials to `.env`
5. Register gateway in routing configuration
6. Add tests in `tests/unit/gateways/`

---

## Testing

### Run All Tests

```bash
npm test
```

### Run Tests in Watch Mode

```bash
npm run test:watch
```

### Test Coverage

```bash
npm test -- --coverage
```

### Test Structure

- **Unit tests** — Individual functions, services, state machine
- **Integration tests** — Multi-layer flows (service + repository)
- **E2E tests** — Complete API request/response cycles
- **Fixtures** — Reusable test data and mocks

### Mock Gateway

For testing without real payment providers, use the mock gateway:

```bash
MOCK_GATEWAY_ENABLED=true npm run dev
```

---

## Deployment

### Production Checklist

- [ ] Set `NODE_ENV=production`
- [ ] Use strong `JWT_SECRET` (generate: `openssl rand -base64 32`)
- [ ] Use strong API keys (generate: `openssl rand -base64 24`)
- [ ] Enable HTTPS in reverse proxy (nginx/Traefik)
- [ ] Configure rate limiting appropriately
- [ ] Set up monitoring and alerting
- [ ] Configure database backups
- [ ] Enable Redis persistence
- [ ] Review error handling and logging
- [ ] Test graceful shutdown
- [ ] Load test the deployment

### Environment Variables for Production

```bash
NODE_ENV=production
PORT=3000
DATABASE_URL=postgresql://prod-user:strong-password@db-host:5432/payment_orchestration
REDIS_URL=redis://redis-host:6379
VALID_API_KEYS=prod-key-1,prod-key-2,prod-key-3
JWT_SECRET=<very-long-random-string>
LOG_LEVEL=warn
```

### Monitoring

Key metrics to monitor:

- Payment success rate
- API response latency
- Database connection pool utilization
- Redis memory usage
- Gateway health metrics
- Error rate by type

### Scaling Considerations

- **Database** — Use read replicas for analytics queries
- **Redis** — Use Redis Cluster for distributed caching
- **API** — Load balance across multiple server instances
- **Jobs** — Run reconciliation on separate worker process
- **Webhooks** — Use message queue for async processing

---

## Documentation

For more detailed information, see:

- [Architecture Breakdown](BACKEND_ARCHITECTURE.txt) — Complete layered architecture details
- [API Specification](docs/api-specification.yaml) — Full OpenAPI spec
- [Database Schema](docs/a4.2-database-schema.md) — Table definitions
- [State Machine](docs/state-machine.md) — Transaction state transitions
- [Webhook Handling](docs/webhook-quick-start.md) — Webhook processing guide
- [Idempotency](docs/idempotency.md) — Duplicate prevention details
- [Setup Guide](docs/setup.md) — Detailed setup instructions

---

## Support

For issues or questions:

1. Check the documentation in `/docs`
2. Review existing error logs
3. Check gateway provider documentation
4. Test with the mock gateway
5. Run tests to identify the issue

---


## Contributing

1. Create a feature branch
2. Make changes with tests
3. Ensure all tests pass
4. Submit a pull request


