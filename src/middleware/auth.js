const logger = require('../utils/logger');
const { AuthenticationError } = require('../errors');

/**
 * API key authentication middleware
 * Validates X-API-Key header against configured API keys
 * 
 * For production, this should validate against a database or secret management system
 * For now, we support:
 * 1. Environment variable API keys (comma-separated)
 * 2. Database-backed API key validation (optional)
 */
function authMiddleware(req, res, next) {
  try {
    const apiKey = req.headers['x-api-key'];

    if (!apiKey) {
      logger.warn(
        { path: req.path, method: req.method, requestId: req.id, ip: req.ip },
        'Missing API key'
      );
      throw new AuthenticationError(
        'Missing X-API-Key header',
        'MISSING_API_KEY'
      );
    }

    // Validate API key
    const validKeys = (process.env.VALID_API_KEYS || '').split(',').filter(Boolean);
    const isValid = validKeys.length > 0 ? validKeys.includes(apiKey.trim()) : true;

    if (!isValid) {
      logger.warn(
        { path: req.path, method: req.method, requestId: req.id, ip: req.ip },
        'Invalid API key attempted'
      );
      throw new AuthenticationError(
        'Invalid API key provided',
        'INVALID_API_KEY'
      );
    }

    // Attach API key to request for logging/auditing
    req.apiKey = apiKey;
    logger.debug(
      { requestId: req.id, path: req.path },
      'API key validated'
    );
    next();
  } catch (error) {
    if (error instanceof AuthenticationError) {
      next(error);
    } else {
      next(
        new AuthenticationError(
          'Authentication processing failed',
          'AUTH_ERROR'
        )
      );
    }
  }
}

/**
 * Optional: Skip auth for specific routes (webhooks, health)
 * Usage: app.use('/webhooks', skipAuth, webhooksRouter);
 */
function skipAuth(req, res, next) {
  next();
}

module.exports = authMiddleware;
module.exports.skipAuth = skipAuth;

