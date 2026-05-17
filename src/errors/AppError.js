/**
 * Standard Application Error
 * Follows A7.2 error response format
 */
class AppError extends Error {
  constructor(code, message, statusCode = 500, details = {}) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
    this.name = 'AppError';
    this.timestamp = new Date().toISOString();
  }
}

/**
 * Gateway Error - wraps gateway-specific errors
 * Automatically translates to standard error format
 * 
 * Supports both:
 * - new GatewayError(gateway, message, { operation, scenario, statusCode, ... })
 * - new GatewayError(code, message, statusCode, gatewayDetails)
 */
class GatewayError extends AppError {
  constructor(code, message, statusCodeOrDetails = 400, gatewayDetails = {}) {
    let actualStatusCode = 400;
    let actualDetails = gatewayDetails;

    // Handle case where third parameter is an object (details) instead of statusCode
    if (typeof statusCodeOrDetails === 'object' && !Array.isArray(statusCodeOrDetails)) {
      actualStatusCode = statusCodeOrDetails.statusCode || 400;
      actualDetails = statusCodeOrDetails;
    } else if (typeof statusCodeOrDetails === 'number') {
      actualStatusCode = statusCodeOrDetails;
      actualDetails = gatewayDetails;
    }

    super(code, message, actualStatusCode, {
      gateway: actualDetails.gateway || code || 'unknown',
      gateway_error_code: actualDetails.gateway_error_code || actualDetails.errorCode || actualDetails.operation || 'UNKNOWN_ERROR',
      gateway_error_description: actualDetails.gateway_error_description || actualDetails.errorDescription || {
        operation: actualDetails.operation || '',
        scenario: actualDetails.scenario || '',
        statusCode: actualStatusCode,
        retryable: actualDetails.retryable || false,
      },
      suggestion: actualDetails.suggestion || '',
    });
    this.name = 'GatewayError';
    this.isGatewayError = true;
  }
}

/**
 * Validation Error - for input validation failures
 */
class ValidationError extends AppError {
  constructor(message = 'Request validation failed', validationErrors = []) {
    super('VALIDATION_ERROR', message, 400, {
      errors: validationErrors,
    });
    this.name = 'ValidationError';
  }
}

/**
 * Authentication Error - for auth failures
 */
class AuthenticationError extends AppError {
  constructor(message = 'Authentication failed', code = 'AUTH_FAILED') {
    super(code, message, 401, {});
    this.name = 'AuthenticationError';
  }
}

/**
 * Not Found Error - for 404 scenarios
 */
class NotFoundError extends AppError {
  constructor(resourceType, identifier) {
    const message = `${resourceType} with identifier "${identifier}" not found`;
    super('RESOURCE_NOT_FOUND', message, 404, {
      resourceType,
      identifier,
    });
    this.name = 'NotFoundError';
  }
}

/**
 * Rate Limit Error - for rate limiting
 */
class RateLimitError extends AppError {
  constructor(message = 'Too many requests', retryAfter = null) {
    const details = {};
    if (retryAfter) {
      details.retry_after_seconds = retryAfter;
    }
    super('RATE_LIMIT_EXCEEDED', message, 429, details);
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

module.exports = {
  AppError,
  GatewayError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
};

