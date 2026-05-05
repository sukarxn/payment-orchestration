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

  // Body parsers
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Core middleware
  app.use(requestId);
  app.use(rateLimiter);

  // Routes
  app.use('/health', healthRouter);
  app.use('/payments', auth, idempotency, paymentsRouter);
  app.use('/webhooks', webhooksRouter);
  app.use('/gateways', auth, gatewaysRouter);
  app.use('/routing', auth, routingRouter);
  app.use('/api/v1/routing', auth, routingRouter);
  app.use('/reconciliation', auth, reconciliationRouter);
  app.use('/analytics', auth, analyticsRouter);

  // Error handler (must be last)
  app.use(errorHandler);

  return app;
}

module.exports = createApp;
