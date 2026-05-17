/**
 * Error Usage Guide
 * 
 * This file demonstrates how to use the standardized error classes
 * throughout the application to ensure A7.2 compliance.
 */

// Import error classes
const {
  AppError,
  GatewayError,
  ValidationError,
  AuthenticationError,
  NotFoundError,
  RateLimitError,
  InvalidStateTransitionError,
  TerminalStateError,
  ConcurrentModificationError,
  IdempotencyError,
} = require('../errors');

const { translateGatewayError } = require('./gateway-error-translator');

/**
 * EXAMPLES OF ERROR USAGE
 */

// ============================================================================
// 1. VALIDATION ERRORS
// ============================================================================

/**
 * Validation errors when input doesn't match schema
 */
function exampleValidationError() {
  const errors = [
    { field: 'amountPaise', message: 'must be a positive integer', code: 'number.positive' },
    { field: 'currency', message: 'must be one of [INR, USD, EUR]', code: 'any.only' },
  ];
  
  throw new ValidationError('Request validation failed', errors);
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "VALIDATION_ERROR",
  //     "message": "Request validation failed",
  //     "details": {
  //       "errors": [...]
  //     }
  //   },
  //   "request_id": "req-uuid",
  //   "timestamp": "2025-03-19T10:30:00.000Z"
  // }
}

// ============================================================================
// 2. AUTHENTICATION ERRORS
// ============================================================================

/**
 * Missing or invalid API key
 */
function exampleAuthenticationErrors() {
  // Missing API key
  throw new AuthenticationError(
    'Missing X-API-Key header',
    'MISSING_API_KEY'
  );
  
  // Invalid API key
  throw new AuthenticationError(
    'Invalid API key provided',
    'INVALID_API_KEY'
  );
}

// ============================================================================
// 3. NOT FOUND ERRORS
// ============================================================================

/**
 * Resource doesn't exist
 */
function exampleNotFoundError() {
  throw new NotFoundError('Payment', 'pay-123-uuid');
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "RESOURCE_NOT_FOUND",
  //     "message": "Payment with identifier \"pay-123-uuid\" not found",
  //     "details": {
  //       "resourceType": "Payment",
  //       "identifier": "pay-123-uuid"
  //     }
  //   }
  // }
}

// ============================================================================
// 4. RATE LIMIT ERRORS
// ============================================================================

/**
 * Rate limiting exceeded
 */
function exampleRateLimitError() {
  const retryAfterSeconds = 60;
  throw new RateLimitError(
    'Too many requests. Please try again later.',
    retryAfterSeconds
  );
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "RATE_LIMIT_EXCEEDED",
  //     "message": "Too many requests. Please try again later.",
  //     "details": {
  //       "retry_after_seconds": 60
  //     }
  //   },
  //   "request_id": "req-uuid"
  // }
  // 
  // Also sets Retry-After header: 60
}

// ============================================================================
// 5. GATEWAY ERRORS
// ============================================================================

/**
 * Payment gateway specific errors
 * Should be translated to standard error codes
 */
async function exampleGatewayErrors(gatewayName, gatewayErrorResponse) {
  try {
    // Make gateway API call
    const result = await callGatewayAPI(gatewayName, paymentData);
  } catch (gatewayError) {
    // Translate gateway error to standard format
    const standardizedError = translateGatewayError(gatewayName, {
      error: gatewayError,
      message: gatewayError.message,
    });
    
    throw standardizedError;
  }
  
  // Example: Direct GatewayError creation
  throw new GatewayError(
    'razorpay',
    'BAD_REQUEST_ERROR',
    'The card issuer has declined this transaction.',
    400,
    'Please try a different payment method or contact your bank.'
  );
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "PAYMENT_AUTH_FAILED",
  //     "message": "Payment authorisation was declined by the issuing bank.",
  //     "details": {
  //       "gateway": "razorpay",
  //       "gateway_error_code": "BAD_REQUEST_ERROR",
  //       "gateway_error_description": "The card issuer has declined this transaction.",
  //       "suggestion": "Please try a different payment method or contact your bank."
  //     }
  //   }
  // }
}

// ============================================================================
// 6. STATE MANAGEMENT ERRORS
// ============================================================================

/**
 * Invalid state transitions
 */
function exampleStateTransitionError() {
  throw new InvalidStateTransitionError(
    'CAPTURED',           // fromState
    'CAPTURE_SUCCESS',    // event
    null,                 // toState (optional)
    {}                    // additional details
  );
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "INVALID_STATE_TRANSITION",
  //     "message": "Cannot transition from CAPTURED on event CAPTURE_SUCCESS"
  //   }
  // }
}

/**
 * Terminal state error - can't transition from terminal state
 */
function exampleTerminalStateError() {
  throw new TerminalStateError('REFUNDED', 'CAPTURE_SUCCESS');
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "TERMINAL_STATE_TRANSITION",
  //     "message": "Cannot transition from terminal state REFUNDED on event CAPTURE_SUCCESS",
  //     "details": {
  //       "fromState": "REFUNDED",
  //       "event": "CAPTURE_SUCCESS"
  //     }
  //   }
  // }
}

/**
 * Concurrent modification error
 */
function exampleConcurrentModificationError() {
  throw new ConcurrentModificationError(
    'Another process is modifying this payment',
    { expectedVersion: 1, actualVersion: 2 }
  );
  
  // Response status: 409 Conflict
}

// ============================================================================
// 7. GENERIC APP ERRORS
// ============================================================================

/**
 * Custom application errors
 */
function exampleAppError() {
  throw new AppError(
    'CUSTOM_ERROR_CODE',
    'Something went wrong with a custom operation',
    400,
    { customField: 'customValue' }
  );
  
  // Response:
  // {
  //   "success": false,
  //   "error": {
  //     "code": "CUSTOM_ERROR_CODE",
  //     "message": "Something went wrong with a custom operation",
  //     "details": {
  //       "customField": "customValue"
  //     }
  //   }
  // }
}

// ============================================================================
// 8. IDEMPOTENCY ERRORS
// ============================================================================

/**
 * Idempotency key conflicts
 */
function exampleIdempotencyError() {
  throw new IdempotencyError(
    'This idempotency key was already used. See previous response for details.'
  );
}

// ============================================================================
// 9. CONTROLLER USAGE PATTERN
// ============================================================================

/**
 * How to use errors in controllers
 */
async function examplePaymentController(req, res, next) {
  try {
    const { paymentId } = req.params;
    
    // Validate input (validation middleware would catch this first)
    if (!paymentId) {
      throw new ValidationError(
        'Request validation failed',
        [{ field: 'paymentId', message: 'Payment ID is required' }]
      );
    }
    
    // Get payment from database
    const payment = await getPaymentFromDatabase(paymentId);
    if (!payment) {
      throw new NotFoundError('Payment', paymentId);
    }
    
    // Check state for operation
    if (payment.state !== 'AUTHORIZED') {
      throw new InvalidStateTransitionError(
        payment.state,
        'CAPTURE_SUCCESS',
        'CAPTURED'
      );
    }
    
    // Try to capture with payment gateway
    try {
      const result = await paymentGateway.capture(payment.gatewayId);
      // Success - return 200
      res.json({
        success: true,
        data: { paymentId, state: 'CAPTURED' },
        request_id: req.id,
      });
    } catch (gatewayError) {
      // Translate gateway error and throw
      throw translateGatewayError(payment.gateway, gatewayError);
    }
  } catch (error) {
    // Error handler middleware will format and return the error
    next(error);
  }
}

// ============================================================================
// 10. MIDDLEWARE USAGE PATTERN
// ============================================================================

/**
 * Custom middleware using errors
 */
function exampleMiddleware(req, res, next) {
  try {
    // Check API key
    const apiKey = req.headers['x-api-key'];
    if (!apiKey) {
      throw new AuthenticationError(
        'Missing X-API-Key header',
        'MISSING_API_KEY'
      );
    }
    
    // Validate API key format
    if (!isValidApiKeyFormat(apiKey)) {
      throw new AuthenticationError(
        'Invalid API key format',
        'INVALID_API_KEY'
      );
    }
    
    next();
  } catch (error) {
    // Pass to error handler middleware
    next(error);
  }
}

// ============================================================================
// 11. WEBHOOK ERROR HANDLING
// ============================================================================

/**
 * Webhook error handling with gateway translation
 */
async function exampleWebhookHandler(req, res, next) {
  try {
    const { gateway } = req.params;
    const webhookPayload = req.body;
    
    // Validate webhook signature
    if (!isValidWebhookSignature(webhookPayload)) {
      throw new AppError(
        'INVALID_WEBHOOK_SIGNATURE',
        'Webhook signature verification failed',
        401
      );
    }
    
    // Process webhook
    const result = await processWebhookEvent(gateway, webhookPayload);
    
    res.json({
      success: true,
      data: { processedEventId: result.eventId },
      request_id: req.id,
    });
  } catch (error) {
    // For webhooks, always return 200 to prevent retries
    // but log the error for investigation
    logger.error({ error, gateway: req.params.gateway }, 'Webhook error');
    
    res.status(200).json({
      success: true,
      data: { error: error.code },
      request_id: req.id,
    });
  }
}

// ============================================================================
// 12. ERROR LOGGING CONTEXT
// ============================================================================

/**
 * Errors automatically include context when logged
 */
function exampleErrorContext() {
  // Error handler automatically logs:
  // {
  //   error: {
  //     message: "...",
  //     code: "...",
  //     statusCode: 400,
  //     details: {...},
  //     stack: "..."
  //   },
  //   requestId: "req-uuid",
  //   path: "/api/v1/payments",
  //   method: "POST",
  //   ip: "192.168.1.1",
  //   userAgent: "...",
  //   timestamp: "2025-03-19T10:30:00.000Z"
  // }
}

// ============================================================================
// BEST PRACTICES
// ============================================================================

/**
 * 1. Use specific error types, not generic AppError
 *    ✅ throw new ValidationError(...)
 *    ❌ throw new AppError('VALIDATION_ERROR', ...)
 *
 * 2. Include suggestion field in details for user-facing errors
 *    ✅ details: { suggestion: "Please try..." }
 *    ❌ Omit suggestion for errors needing support
 *
 * 3. Translate gateway errors immediately
 *    ✅ throw translateGatewayError(gateway, gatewayError)
 *    ❌ throw raw gateway error
 *
 * 4. Include context in details
 *    ✅ details: { expectedState: 'AUTHORIZED', actualState: 'CREATED' }
 *    ❌ Empty details
 *
 * 5. Use appropriate HTTP status codes
 *    ✅ 400 for validation, 401 for auth, 404 for not found
 *    ❌ Always 500 for errors
 *
 * 6. Never expose sensitive data in errors
 *    ✅ "Payment processing failed"
 *    ❌ "Database connection failed: password@host"
 */

module.exports = {
  // Export examples for documentation
  exampleValidationError,
  exampleAuthenticationErrors,
  exampleNotFoundError,
  exampleRateLimitError,
  exampleGatewayErrors,
  exampleStateTransitionError,
  exampleTerminalStateError,
  exampleConcurrentModificationError,
  exampleAppError,
  exampleIdempotencyError,
  examplePaymentController,
  exampleMiddleware,
  exampleWebhookHandler,
};
