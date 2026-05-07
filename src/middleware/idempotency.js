const logger = require('../utils/logger');
const { AppError } = require('../errors');
const IdempotencyService = require('../services/idempotency.service');

/**
 * Idempotency middleware that enforces the A4.1 locking strategy.
 * Attaches IdempotencyService to the request for use by route handlers.
 *
 * The idempotency key can be provided via:
 * 1. Idempotency-Key header (preferred)
 * 2. idempotency_key query parameter
 * 3. idempotency_key in request body
 *
 * @param {Pool} pool - PostgreSQL connection pool
 * @returns {function} Express middleware
 */
function createIdempotencyMiddleware(pool) {
  if (!pool) {
    throw new Error('Database pool is required for idempotency middleware');
  }

  const idempotencyService = new IdempotencyService(pool);

  return (req, res, next) => {
    // Extract idempotency key from multiple sources
    const idempotencyKey =
      req.headers['idempotency-key'] ||
      req.headers['x-idempotency-key'] ||
      req.query.idempotency_key ||
      (req.body && req.body.idempotency_key);

    // For endpoints that don't require idempotency, pass through
    if (!idempotencyKey) {
      // Attach service anyway, but mark as not required
      req.idempotencyService = idempotencyService;
      req.idempotencyKey = null;
      return next();
    }

    // Validate idempotency key format
    if (!idempotencyService.isValidIdempotencyKey(idempotencyKey)) {
      logger.warn(
        { idempotencyKey },
        'Invalid idempotency key format'
      );
      return next(
        new AppError(
          'INVALID_IDEMPOTENCY_KEY',
          'Idempotency-Key must be a valid UUID (v4)',
          400,
          { idempotencyKey }
        )
      );
    }

    // Attach service and key to request for use by handlers
    req.idempotencyService = idempotencyService;
    req.idempotencyKey = idempotencyKey;

    logger.debug(
      { idempotencyKey, path: req.path, method: req.method },
      'Idempotency key validated'
    );

    next();
  };
}

module.exports = createIdempotencyMiddleware;
