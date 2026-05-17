const {
  AppError,
  GatewayError: GatewayErrorBase,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
} = require('./AppError');

class InvalidStateTransitionError extends AppError {
  constructor(fromState, event, toState = null, details = {}) {
    super(
      'INVALID_STATE_TRANSITION',
      `Cannot transition from ${fromState} on event ${event}`,
      400,
      { fromState, toState, event, ...details }
    );
    this.name = 'InvalidStateTransitionError';
  }
}

class TerminalStateError extends AppError {
  constructor(fromState, event) {
    super(
      'TERMINAL_STATE_TRANSITION',
      `Cannot transition from terminal state ${fromState} on event ${event}`,
      409,
      { fromState, event }
    );
    this.name = 'TerminalStateError';
  }
}

class ConcurrentModificationError extends AppError {
  constructor(message = 'Concurrent transaction modification detected', details = {}) {
    super(
      'CONCURRENT_MODIFICATION',
      message,
      409,
      details
    );
    this.name = 'ConcurrentModificationError';
  }
}

/**
 * Enhanced GatewayError that follows A7.2 format
 */
class GatewayError extends GatewayErrorBase {
  constructor(gatewayName, errorCode, errorDescription, statusCode = 400, suggestion = '') {
    // Map gateway errors to standard error codes
    const standardCode = mapGatewayErrorToStandardCode(errorCode);
    
    super(
      standardCode,
      getStandardErrorMessage(standardCode, errorDescription),
      statusCode,
      {
        gateway: gatewayName,
        errorCode,
        errorDescription,
        suggestion,
      }
    );
    this.name = 'GatewayError';
    this.gatewayName = gatewayName;
  }
}

class IdempotencyError extends AppError {
  constructor(message) {
    super(
      'IDEMPOTENCY_ERROR',
      message,
      400
    );
    this.name = 'IdempotencyError';
  }
}

/**
 * Maps gateway-specific error codes to standard error codes (A7.2)
 */
function mapGatewayErrorToStandardCode(errorCode) {
  const errorMap = {
    // Razorpay
    'BAD_REQUEST_ERROR': 'PAYMENT_AUTH_FAILED',
    'GATEWAY_ERROR': 'GATEWAY_UNAVAILABLE',
    'GATEWAY_TIMEOUT': 'PAYMENT_TIMEOUT',
    'INVALID_API_KEY': 'GATEWAY_CONFIG_ERROR',
    
    // Stripe
    'card_error': 'PAYMENT_AUTH_FAILED',
    'rate_limit': 'RATE_LIMIT_EXCEEDED',
    'authentication_error': 'GATEWAY_AUTH_FAILED',
    'invalid_request_error': 'INVALID_REQUEST',
    'api_error': 'GATEWAY_UNAVAILABLE',
    
    // PayU
    'PAYMENT_GATEWAY_ERROR': 'GATEWAY_UNAVAILABLE',
    'INVALID_TRANSACTION': 'INVALID_REQUEST',
    'TIMEOUT': 'PAYMENT_TIMEOUT',
    
    // UPI
    'TRANSACTION_DECLINED': 'PAYMENT_AUTH_FAILED',
    'DEVICE_ERROR': 'UPI_ERROR',
    'NETWORK_ERROR': 'NETWORK_ERROR',
  };

  return errorMap[errorCode] || 'PAYMENT_PROCESSING_ERROR';
}

/**
 * Gets standard error message based on error code
 */
function getStandardErrorMessage(code, gatewayDescription) {
  const messages = {
    'PAYMENT_AUTH_FAILED': 'Payment authorisation was declined by the issuing bank.',
    'GATEWAY_UNAVAILABLE': 'Payment gateway is currently unavailable. Please try again later.',
    'PAYMENT_TIMEOUT': 'Payment processing timed out. Please try again.',
    'GATEWAY_CONFIG_ERROR': 'Payment gateway configuration error.',
    'GATEWAY_AUTH_FAILED': 'Failed to authenticate with payment gateway.',
    'INVALID_REQUEST': 'Invalid payment request. Please check your input.',
    'PAYMENT_PROCESSING_ERROR': `Payment processing failed: ${gatewayDescription}`,
    'NETWORK_ERROR': 'Network error during payment processing. Please try again.',
    'UPI_ERROR': 'UPI transaction failed. Please try again or use another payment method.',
  };

  return messages[code] || 'Payment processing failed. Please contact support.';
}

module.exports = {
  AppError,
  GatewayError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  ConcurrentModificationError,
  InvalidStateTransitionError,
  TerminalStateError,
  IdempotencyError,
  // Utilities
  mapGatewayErrorToStandardCode,
  getStandardErrorMessage,
};
