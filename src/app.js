const express      = require('express');
const cors         = require('cors');
const requestId    = require('./middleware/request-id');
const auth         = require('./middleware/auth');
const { globalLimiter } = require('./middleware/rate-limiter');
const createIdempotencyMiddleware = require('./middleware/idempotency');
const errorHandler = require('./middleware/error-handler');
const pool         = require('./config/database');

const paymentsRouter       = require('./routes/payments.routes');
const createWebhooksRouter = require('./routes/webhooks.routes');
const gatewaysRouter       = require('./routes/gateways.routes');
const routingRouter        = require('./routes/routing.routes');
const reconciliationRouter = require('./routes/reconciliation.routes');
const analyticsRouter      = require('./routes/analytics.routes');
const healthRouter         = require('./routes/health.routes');

function createApp() {
  const app = express();

  // Initialize payment rate limiter at app startup (not per-request)
  // DISABLED FOR NOW - causing IPv6 and initialization issues
  // try {
  //   initPaymentLimiter();
  //   logger.info('Payment rate limiter initialized');
  // } catch (error) {
  //   logger.error({ error: error.message }, 'Failed to initialize payment rate limiter');
  // }

  // Initialize middleware with database pool
  const idempotency = createIdempotencyMiddleware(pool);

  // CORS configuration
  app.use(cors({
    origin: process.env.FRONTEND_URL || 'http://localhost:5174',
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'x-api-key']
  }));

  // Body parsers
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Core middleware - apply in order
  app.use(requestId);
  app.use(globalLimiter);

  // Initialize webhook router with database pool
  const webhooksRouter = createWebhooksRouter(pool);

  // Routes with authentication (except webhooks and health)
  app.use('/api/v1/health', healthRouter);
  app.use('/api/v1/webhooks', webhooksRouter);
  
  // Protected routes
  app.use('/api/v1/payments', auth, idempotency, paymentsRouter);
  app.use('/api/v1/gateways', auth, gatewaysRouter);
  app.use('/api/v1/routing', auth, routingRouter);
  app.use('/api/v1/reconciliation', auth, reconciliationRouter);
  app.use('/api/v1/analytics', auth, analyticsRouter);

  // Backward compatibility routes (without /api/v1 prefix)
  app.use('/payments', auth, idempotency, paymentsRouter);
  app.use('/webhooks', webhooksRouter);
  app.use('/gateways', auth, gatewaysRouter);
  app.use('/routing', auth, routingRouter);
  app.use('/reconciliation', auth, reconciliationRouter);
  app.use('/analytics', auth, analyticsRouter);
  app.use('/health', healthRouter);

  // Error handler (must be last)
  app.use(errorHandler);

  return app;
}

module.exports = createApp;
