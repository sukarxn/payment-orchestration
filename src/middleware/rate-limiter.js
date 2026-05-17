const rateLimit = require('express-rate-limit');
const RedisStore = require('rate-limit-redis');
const redis = require('../config/redis');
const logger = require('../utils/logger');
const { RateLimitError } = require('../errors');

/**
 * A7.2 compliant rate limit error handler
 * Returns proper error format with retry-after info
 */
function rateLimitHandler(windowMs) {
  return (req, res, next, options) => {
    const retryAfter = Math.ceil(options.windowMs / 1000);
    logger.warn(
      { ip: req.ip, requestId: req.id, retryAfter },
      'Rate limit exceeded'
    );
    
    const error = new RateLimitError(
      'Too many requests. Please try again later.',
      retryAfter
    );

    const timestamp = new Date().toISOString();
    return res
      .status(429)
      .set('Retry-After', retryAfter.toString())
      .json({
        success: false,
        error: {
          code: error.code,
          message: error.message,
          details: {
            retry_after_seconds: retryAfter,
            window_ms: windowMs,
          },
        },
        request_id: req.id,
        timestamp,
      });
  };
}

/**
 * Global rate limiter - applies to all requests
 * 100 requests per 15 minutes per IP
 */
const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 100, // 100 requests per windowMs
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  skip: (req) => req.ip === '::1' || req.ip === '127.0.0.1', // Skip localhost
  handler: rateLimitHandler(15 * 60 * 1000),
});

/**
 * Payment endpoint rate limiter - stricter limits
 * 10 payment creation requests per minute per API key
 * Initialized at app startup, not per-request
 */
let paymentLimiter = null;

function initPaymentLimiter() {
  try {
    // Check if Redis is available
    if (redis && redis.status !== 'close' && redis.status !== 'reconnecting') {
      paymentLimiter = rateLimit({
        store: new RedisStore({
          client: redis,
          prefix: 'rl:payment:',
        }),
        windowMs: 1 * 60 * 1000, // 1 minute
        max: 10, // 10 requests per windowMs
        keyGenerator: (req) => {
          // Rate limit by API key if available, else by IP
          return req.apiKey || req.ip;
        },
        skip: (req) => req.ip === '::1' || req.ip === '127.0.0.1', // Skip localhost
        handler: rateLimitHandler(1 * 60 * 1000),
      });
      logger.info('Redis-backed payment rate limiter initialized');
    } else {
      throw new Error('Redis not available');
    }
  } catch (error) {
    logger.warn(
      { error: error.message },
      'Failed to initialize Redis-backed rate limiter, falling back to memory'
    );
    // Fallback to in-memory rate limiter
    paymentLimiter = rateLimit({
      windowMs: 1 * 60 * 1000,
      max: 10,
      keyGenerator: (req) => req.apiKey || req.ip,
      skip: (req) => req.ip === '::1' || req.ip === '127.0.0.1', // Skip localhost
      handler: rateLimitHandler(1 * 60 * 1000),
    });
  }
}

/**
 * Get the payment limiter (must be initialized before use)
 */
function getPaymentLimiter() {
  if (!paymentLimiter) {
    throw new Error('Payment limiter not initialized. Call initPaymentLimiter() at app startup.');
  }
  return paymentLimiter;
}

/**
 * Middleware wrapper for payment limiter
 */
function paymentRateLimiter(req, res, next) {
  try {
    const limiter = getPaymentLimiter();
    limiter(req, res, next);
  } catch (error) {
    logger.error(
      { error: error.message },
      'Rate limiter error'
    );
    // If limiter fails, just continue (don't block the request)
    next();
  }
}

module.exports = {
  globalLimiter,
  paymentRateLimiter,
  initPaymentLimiter,
};

