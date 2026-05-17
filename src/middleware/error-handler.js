const logger = require('../utils/logger');
const { AppError } = require('../errors');

/**
 * A7.2 Standard Error Response Format
 * Standardized error responses across all endpoints
 */
function formatErrorResponse(error, requestId) {
  const timestamp = new Date().toISOString();
  
  // Extract error details
  const code = error.code || 'INTERNAL_SERVER_ERROR';
  const message = error.message || 'An unexpected error occurred';
  const details = error.details || {};

  // Build error object following A7.2 format
  const errorObject = {
    code,
    message,
  };

  // Include detailed error information if available
  if (details && Object.keys(details).length > 0) {
    errorObject.details = details;
  }

  // Include suggestion if available (helpful for client)
  if (details.suggestion) {
    errorObject.suggestion = details.suggestion;
  }

  return {
    success: false,
    error: errorObject,
    request_id: requestId,
    timestamp,
  };
}

/**
 * Sanitize error for logging (remove sensitive data)
 */
function sanitizeErrorForLogging(err) {
  const sensitiveFields = ['password', 'token', 'api_key', 'secret', 'card_number', 'cvv'];
  
  const sanitized = {
    message: err.message,
    code: err.code,
    statusCode: err.statusCode,
    name: err.name,
  };

  if (err.details) {
    sanitized.details = JSON.parse(JSON.stringify(err.details));
    
    // Remove sensitive fields from details
    sensitiveFields.forEach(field => {
      if (sanitized.details[field]) {
        sanitized.details[field] = '[REDACTED]';
      }
    });
  }

  return sanitized;
}

/**
 * Express error handling middleware (4 parameters required!)
 * Catches all errors and returns standard error format (A7.2)
 * 
 * Must be registered as the LAST middleware in the app
 */
function errorHandler(err, req, res, next) {
  const requestId = req.id || 'unknown';
  const timestamp = new Date().toISOString();

  // Sanitize error for logging
  const sanitizedError = sanitizeErrorForLogging(err);

  // Log error with full context
  logger.error(
    {
      error: sanitizedError,
      requestId,
      path: req.path,
      method: req.method,
      ip: req.ip,
      userAgent: req.get('user-agent'),
      timestamp,
      stack: err.stack,
    },
    'Request error'
  );

  // Check if response already sent
  if (res.headersSent) {
    return next(err);
  }

  // Convert unknown errors to AppError
  let appError = err;
  if (!(err instanceof AppError)) {
    appError = new AppError(
      'INTERNAL_SERVER_ERROR',
      err.message || 'An unexpected error occurred',
      500,
      {}
    );
  }

  // Determine HTTP status code
  const statusCode = appError.statusCode || 500;

  // Add retry-after header for rate limit errors
  if (appError.code === 'RATE_LIMIT_EXCEEDED' && appError.retryAfter) {
    res.set('Retry-After', appError.retryAfter.toString());
  }

  // Send error response in A7.2 format
  res.status(statusCode).json(formatErrorResponse(appError, requestId));
}

module.exports = errorHandler;

