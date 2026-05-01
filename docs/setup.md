# Payment Orchestration Layer — Project Setup

## Prerequisites

Ensure the following are installed before you begin:

- **Node.js** v20+ — `node --version`
- **npm** v10+ — `npm --version`
- **Docker + Docker Compose** — for Postgres and Redis
- **Git**

---

## 1. Initialise the project

```bash
mkdir payment-orchestration
cd payment-orchestration
git init
npm init -y
```

---

## 2. Install dependencies

```bash
# Runtime
npm install express pg ioredis jsonwebtoken joi pino pino-pretty uuid \
  express-rate-limit rate-limit-redis node-cron dotenv

# Dev
npm install -D nodemon jest supertest
```

---

## 3. Folder structure

Create the full directory tree:

```bash
mkdir -p src/{config,routes,controllers,services,state-machine,gateways,middleware,repositories,utils,errors}
mkdir -p migrations tests/{unit,integration,fixtures} scripts
```

The complete structure once populated:

```
payment-orchestration/
├── .env.example
├── .env                        # gitignored
├── package.json
├── jest.config.js
├── docker-compose.yml
│
├── scripts/
│   └── migrate.js              # runs SQL migrations in order
│
├── src/
│   ├── app.js                  # Express factory — middleware stack
│   ├── server.js               # http.createServer, listen, graceful shutdown
│   │
│   ├── config/
│   │   ├── index.js            # loads + validates env (joi)
│   │   ├── database.js         # pg Pool setup
│   │   └── redis.js            # ioredis client
│   │
│   ├── routes/                 # thin — just wire controllers to paths
│   │   ├── payments.routes.js
│   │   ├── webhooks.routes.js
│   │   ├── gateways.routes.js
│   │   ├── routing.routes.js
│   │   ├── reconciliation.routes.js
│   │   ├── analytics.routes.js
│   │   └── health.routes.js
│   │
│   ├── controllers/            # validate request → call service → return response
│   │   ├── payment.controller.js
│   │   ├── webhook.controller.js
│   │   ├── gateway.controller.js
│   │   └── reconciliation.controller.js
│   │
│   ├── services/               # all business logic lives here
│   │   ├── payment.service.js      # orchestrates state machine + gateway calls
│   │   ├── routing.service.js      # weighted scoring + circuit breaker
│   │   ├── idempotency.service.js  # key lock / check / cache in Redis
│   │   ├── webhook.service.js      # sig verify → dedup → state apply
│   │   └── reconciliation.service.js # cron, stale tx poll
│   │
│   ├── state-machine/
│   │   ├── states.js           # CREATED, AUTHORISED, CAPTURED … (12 states)
│   │   ├── transitions.js      # allowed [fromState][event] → toState map
│   │   └── machine.js          # transition(), throws InvalidStateTransitionError
│   │
│   ├── gateways/               # one adapter per provider
│   │   ├── base.gateway.js     # abstract: authorize, capture, refund, verify
│   │   ├── razorpay.gateway.js
│   │   ├── stripe.gateway.js
│   │   ├── payu.gateway.js
│   │   ├── upi.gateway.js
│   │   └── circuit-breaker.js  # CLOSED / OPEN / HALF-OPEN per gateway
│   │
│   ├── middleware/
│   │   ├── auth.js             # JWT verify
│   │   ├── idempotency.js      # reads Idempotency-Key header, calls service
│   │   ├── rate-limiter.js     # Redis sliding window
│   │   ├── request-id.js       # attaches req.id (uuid v4)
│   │   └── error-handler.js    # maps errors → standard error schema
│   │
│   ├── repositories/           # all SQL queries — no business logic
│   │   ├── transaction.repo.js
│   │   ├── state-log.repo.js
│   │   ├── gateway-route.repo.js
│   │   ├── webhook-event.repo.js
│   │   ├── refund.repo.js
│   │   └── gateway-metrics.repo.js
│   │
│   ├── utils/
│   │   ├── logger.js           # pino structured logger
│   │   ├── crypto.js           # timingSafeEqual wrappers for HMAC sig checks
│   │   └── amount.js           # paise ↔ rupee helpers (never use floats)
│   │
│   └── errors/
│       ├── AppError.js         # base class: code, message, statusCode, details
│       └── index.js            # InvalidStateTransitionError, GatewayError, etc.
│
├── migrations/                 # plain SQL, one file per table
│   ├── 001_create_transactions.sql
│   ├── 002_create_transaction_state_log.sql
│   ├── 003_create_gateway_routes.sql
│   ├── 004_create_idempotency_keys.sql
│   ├── 005_create_processed_webhook_events.sql
│   ├── 006_create_gateway_health_metrics.sql
│   ├── 007_create_reconciliation_log.sql
│   ├── 008_create_refunds.sql
│   ├── 009_create_gateway_config.sql
│   └── 010_create_routing_config.sql
│
└── tests/
    ├── unit/                   # state machine, routing scoring, idempotency
    ├── integration/            # payment flow end-to-end with real pg + redis
    └── fixtures/               # gateway performance seed data from spec
```

---

## 4. Environment variables

Copy the template and fill in your values:

```bash
cp .env.example .env
```

**`.env.example`**

```bash
NODE_ENV=development
PORT=3000

# PostgreSQL
DB_HOST=localhost
DB_PORT=5432
DB_NAME=payment_orchestration
DB_USER=pguser
DB_PASSWORD=pgpassword
DB_POOL_MAX=20

# Redis
REDIS_URL=redis://localhost:6379

# Auth
JWT_SECRET=change_me_to_a_random_32_char_string_minimum

# Gateways
RAZORPAY_KEY_ID=
RAZORPAY_KEY_SECRET=
RAZORPAY_WEBHOOK_SECRET=

STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

PAYU_MERCHANT_KEY=
PAYU_MERCHANT_SALT=

UPI_NPCI_CERT_PATH=
```

> **Important:** `JWT_SECRET` must be at minimum 32 characters. The config validator will throw on startup if it is shorter.

---

## 5. Start Postgres and Redis

**`docker-compose.yml`**

```yaml
version: '3.9'
services:
  postgres:
    image: postgres:16-alpine
    environment:
      POSTGRES_DB: payment_orchestration
      POSTGRES_USER: pguser
      POSTGRES_PASSWORD: pgpassword
    ports:
      - "5432:5432"
    volumes:
      - pgdata:/var/lib/postgresql/data

  redis:
    image: redis:7-alpine
    ports:
      - "6379:6379"

volumes:
  pgdata:
```

```bash
docker-compose up -d
# verify both containers are healthy
docker-compose ps
```

---

## 6. Run database migrations

**`scripts/migrate.js`**

```js
require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  host:     process.env.DB_HOST,
  port:     process.env.DB_PORT,
  database: process.env.DB_NAME,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ DEFAULT NOW()
    )
  `);

  const { rows } = await pool.query('SELECT filename FROM schema_migrations');
  const applied = new Set(rows.map(r => r.filename));

  const dir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();

  for (const file of files) {
    if (applied.has(file)) { console.log(`skip  ${file}`); continue; }
    const sql = fs.readFileSync(path.join(dir, file), 'utf8');
    await pool.query(sql);
    await pool.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
    console.log(`apply ${file}`);
  }

  await pool.end();
  console.log('Migrations complete.');
}

migrate().catch(err => { console.error(err); process.exit(1); });
```

Add the script to `package.json`:

```json
"scripts": {
  "migrate": "node scripts/migrate.js"
}
```

Run it:

```bash
npm run migrate
```

---

## 7. Key source files

### `src/config/index.js` — env validation

```js
const Joi = require('joi');

const schema = Joi.object({
  NODE_ENV:    Joi.string().valid('development', 'test', 'production').default('development'),
  PORT:        Joi.number().default(3000),
  DB_HOST:     Joi.string().required(),
  DB_PORT:     Joi.number().default(5432),
  DB_NAME:     Joi.string().required(),
  DB_USER:     Joi.string().required(),
  DB_PASSWORD: Joi.string().required(),
  DB_POOL_MAX: Joi.number().default(20),
  REDIS_URL:   Joi.string().uri().required(),
  JWT_SECRET:  Joi.string().min(32).required(),
}).unknown(true);

const { error, value } = schema.validate(process.env);
if (error) throw new Error(`Config validation error: ${error.message}`);

module.exports = value;
```

### `src/app.js` — Express factory

```js
const express      = require('express');
const requestId    = require('./middleware/request-id');
const auth         = require('./middleware/auth');
const rateLimiter  = require('./middleware/rate-limiter');
const idempotency  = require('./middleware/idempotency');
const errorHandler = require('./middleware/error-handler');

const paymentsRouter       = require('./routes/payments.routes');
const webhooksRouter       = require('./routes/webhooks.routes');
const gatewaysRouter       = require('./routes/gateways.routes');
const routingRouter        = require('./routes/routing.routes');
const reconciliationRouter = require('./routes/reconciliation.routes');
const analyticsRouter      = require('./routes/analytics.routes');
const healthRouter         = require('./routes/health.routes');

function createApp() {
  const app = express();

  // raw body must be preserved for webhook HMAC signature verification
  app.use('/api/v1/webhooks', express.raw({ type: 'application/json' }));
  app.use(express.json());

  app.use(requestId);
  app.use(rateLimiter);

  // public routes (no JWT required)
  app.use('/api/v1/health',   healthRouter);
  app.use('/api/v1/webhooks', webhooksRouter); // signature verified inside controller

  // authenticated routes
  app.use('/api/v1', auth);
  app.use('/api/v1/payments',       idempotency, paymentsRouter);
  app.use('/api/v1/gateways',       gatewaysRouter);
  app.use('/api/v1/routing',        routingRouter);
  app.use('/api/v1/reconciliation', reconciliationRouter);
  app.use('/api/v1/analytics',      analyticsRouter);

  app.use(errorHandler); // must be last

  return app;
}

module.exports = createApp;
```

### `src/server.js` — entry point with graceful shutdown

```js
require('dotenv').config();
const http   = require('http');
const createApp = require('./app');
const logger    = require('./utils/logger');
const config    = require('./config');
const pool      = require('./config/database');
const redis     = require('./config/redis');

const app    = createApp();
const server = http.createServer(app);

server.listen(config.PORT, () => {
  logger.info({ port: config.PORT, env: config.NODE_ENV }, 'Server started');
});

async function shutdown(signal) {
  logger.info({ signal }, 'Graceful shutdown initiated');
  server.close(async () => {
    await pool.end();
    await redis.quit();
    logger.info('Shutdown complete');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT',  () => shutdown('SIGINT'));
```

---

## 8. npm scripts

Add these to `package.json`:

```json
"scripts": {
  "start":      "node src/server.js",
  "dev":        "nodemon src/server.js",
  "migrate":    "node scripts/migrate.js",
  "test":       "jest --runInBand",
  "test:watch": "jest --watch"
}
```

---

## 9. `.gitignore`

```
node_modules/
.env
*.log
coverage/
```

---

## 10. Start the dev server

```bash
npm run dev
```

You should see:

```
{"level":"info","port":3000,"env":"development","msg":"Server started"}
```

Hit the health check to confirm everything is wired up:

```bash
curl http://localhost:3000/api/v1/health
# → {"status":"ok","timestamp":"..."}
```

---

## Critical conventions

| Rule | Why |
|---|---|
| Store amounts as `BIGINT` paise, never `FLOAT` | Floating point precision errors corrupt financial data |
| Preserve raw request body on `/webhooks/*` | HMAC verification hashes the exact bytes received — JSON re-serialisation breaks the signature |
| Every mutating payment request requires `Idempotency-Key` header | Prevents duplicate charges on client retries |
| `DB_POOL_MAX=20` (conservative default) | Postgres default `max_connections=100`; leave headroom for migrations, psql, monitoring |
| Use `crypto.timingSafeEqual` for all HMAC comparisons | Prevents timing-based signature forgery attacks |