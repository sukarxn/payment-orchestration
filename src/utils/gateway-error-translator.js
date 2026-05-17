/**
 * Gateway Error Translator (A7.2)
 * 
 * Translates gateway-specific error responses into standard error format
 * Handles error codes and messages from all supported payment gateways:
 * - Razorpay
 * - Stripe
 * - PayU
 * - UPI Providers
 */

const { GatewayError, mapGatewayErrorToStandardCode } = require('../errors');

/**
 * Razorpay Error Translator
 * @param {Object} gatewayErrorResponse - Razorpay error response
 * @returns {GatewayError} - Standardized error
 */
function translateRazorpayError(gatewayErrorResponse) {
  const errorCode = gatewayErrorResponse.error?.code || 'UNKNOWN_ERROR';
  const errorDescription = gatewayErrorResponse.error?.description || gatewayErrorResponse.message || 'Unknown error';
  
  // Map specific Razorpay error codes
  const suggestionMap = {
    'BAD_REQUEST_ERROR': 'Please verify your card details and try again. If the problem persists, try a different payment method.',
    'GATEWAY_ERROR': 'Payment gateway is temporarily unavailable. Please try again in a few moments.',
    'GATEWAY_TIMEOUT': 'Payment processing timed out. Please check your payment status before retrying.',
    'INVALID_API_KEY': 'Payment gateway configuration error. Please contact support.',
    'INVALID_MERCHANT': 'Invalid merchant configuration. Please contact support.',
    'PAYMENT_FAILED': 'Payment failed. Please try again or use a different payment method.',
  };

  const suggestion = suggestionMap[errorCode] || 'Please try again later or contact support.';

  return new GatewayError(
    'razorpay',
    errorCode,
    errorDescription,
    mapRazorpayStatusCode(errorCode),
    suggestion
  );
}

/**
 * Stripe Error Translator
 * @param {Object} gatewayErrorResponse - Stripe error response
 * @returns {GatewayError} - Standardized error
 */
function translateStripeError(gatewayErrorResponse) {
  const error = gatewayErrorResponse.error || gatewayErrorResponse;
  const errorCode = error.code || error.type || 'UNKNOWN_ERROR';
  const errorMessage = error.message || 'Unknown error';

  const suggestionMap = {
    'card_error': 'Card was declined. Please verify your card details or try a different card.',
    'rate_limit': 'Too many requests. Please wait a moment and try again.',
    'authentication_error': 'Authentication failed. Please verify your payment details.',
    'invalid_request_error': 'Invalid payment request. Please check your input and try again.',
    'api_error': 'Payment gateway error. Please try again later.',
    'card_declined': 'Card was declined by the issuing bank. Try a different card.',
    'lost_card': 'The card has been reported lost. Please use a different card.',
    'stolen_card': 'The card has been reported stolen. Please use a different card.',
    'expired_card': 'Card has expired. Please update your card details.',
    'incorrect_cvc': 'Incorrect security code. Please verify and try again.',
    'processing_error': 'Payment processing error. Please try again.',
  };

  const suggestion = suggestionMap[errorCode] || 'Please try again later or contact support.';

  return new GatewayError(
    'stripe',
    errorCode,
    errorMessage,
    mapStripeStatusCode(errorCode),
    suggestion
  );
}

/**
 * PayU Error Translator
 * @param {Object} gatewayErrorResponse - PayU error response
 * @returns {GatewayError} - Standardized error
 */
function translatePayuError(gatewayErrorResponse) {
  const errorCode = gatewayErrorResponse.error_code || gatewayErrorResponse.errorCode || 'UNKNOWN_ERROR';
  const errorDescription = gatewayErrorResponse.error_description || gatewayErrorResponse.message || 'Unknown error';

  const suggestionMap = {
    'PAYMENT_GATEWAY_ERROR': 'Payment gateway error. Please try again.',
    'INVALID_TRANSACTION': 'Invalid transaction details. Please verify and try again.',
    'TIMEOUT': 'Payment processing timed out. Please check your payment status before retrying.',
    'DECLINED': 'Payment was declined. Try a different payment method.',
    'INVALID_CUSTOMER': 'Invalid customer information. Please verify your details.',
    'DUPLICATE_TRANSACTION': 'Duplicate transaction detected. Please check your payment history.',
    'MERCHANT_INACTIVE': 'Merchant account is inactive. Please contact support.',
  };

  const suggestion = suggestionMap[errorCode] || 'Please try again later or contact support.';

  return new GatewayError(
    'payu',
    errorCode,
    errorDescription,
    mapPayuStatusCode(errorCode),
    suggestion
  );
}

/**
 * UPI Error Translator
 * @param {Object} gatewayErrorResponse - UPI error response
 * @returns {GatewayError} - Standardized error
 */
function translateUpiError(gatewayErrorResponse) {
  const errorCode = gatewayErrorResponse.error_code || gatewayErrorResponse.errorCode || 'UNKNOWN_ERROR';
  const errorDescription = gatewayErrorResponse.error_description || gatewayErrorResponse.message || 'Unknown error';

  const suggestionMap = {
    'TRANSACTION_DECLINED': 'UPI transaction was declined. Please verify your UPI ID and PIN, then try again.',
    'DEVICE_ERROR': 'Error accessing UPI on your device. Please try again.',
    'NETWORK_ERROR': 'Network error. Please check your connection and retry.',
    'INVALID_UPI_ID': 'Invalid UPI ID. Please verify your UPI address.',
    'TIMEOUT': 'UPI transaction timed out. Please check the status before retrying.',
    'PIN_INCORRECT': 'Incorrect UPI PIN. Please verify and try again.',
    'LIMIT_EXCEEDED': 'Transaction limit exceeded. Please try a smaller amount.',
    'APP_NOT_INSTALLED': 'UPI app not installed or configured. Please install a UPI app and try again.',
  };

  const suggestion = suggestionMap[errorCode] || 'Please try again later or contact support.';

  return new GatewayError(
    'upi',
    errorCode,
    errorDescription,
    mapUpiStatusCode(errorCode),
    suggestion
  );
}

/**
 * Map Razorpay error codes to HTTP status codes
 */
function mapRazorpayStatusCode(errorCode) {
  const statusMap = {
    'BAD_REQUEST_ERROR': 400,
    'GATEWAY_ERROR': 502,
    'GATEWAY_TIMEOUT': 504,
    'INVALID_API_KEY': 500,
    'PAYMENT_FAILED': 400,
  };
  return statusMap[errorCode] || 502;
}

/**
 * Map Stripe error codes to HTTP status codes
 */
function mapStripeStatusCode(errorCode) {
  const statusMap = {
    'card_error': 400,
    'rate_limit': 429,
    'authentication_error': 401,
    'invalid_request_error': 400,
    'api_error': 502,
  };
  return statusMap[errorCode] || 502;
}

/**
 * Map PayU error codes to HTTP status codes
 */
function mapPayuStatusCode(errorCode) {
  const statusMap = {
    'PAYMENT_GATEWAY_ERROR': 502,
    'INVALID_TRANSACTION': 400,
    'TIMEOUT': 504,
    'DECLINED': 400,
  };
  return statusMap[errorCode] || 502;
}

/**
 * Map UPI error codes to HTTP status codes
 */
function mapUpiStatusCode(errorCode) {
  const statusMap = {
    'TRANSACTION_DECLINED': 400,
    'DEVICE_ERROR': 500,
    'NETWORK_ERROR': 502,
    'INVALID_UPI_ID': 400,
    'TIMEOUT': 504,
    'PIN_INCORRECT': 400,
    'LIMIT_EXCEEDED': 400,
  };
  return statusMap[errorCode] || 502;
}

/**
 * Universal gateway error translator
 * @param {string} gatewayName - Name of the gateway (razorpay, stripe, payu, upi)
 * @param {Object} gatewayErrorResponse - Gateway error response
 * @returns {GatewayError} - Standardized error
 */
function translateGatewayError(gatewayName, gatewayErrorResponse) {
  const translators = {
    razorpay: translateRazorpayError,
    stripe: translateStripeError,
    payu: translatePayuError,
    upi: translateUpiError,
  };

  const translator = translators[gatewayName];
  if (!translator) {
    // Fallback for unknown gateway
    return new GatewayError(
      gatewayName,
      'UNKNOWN_GATEWAY_ERROR',
      'Unknown gateway error',
      502,
      'Please contact support.'
    );
  }

  try {
    return translator(gatewayErrorResponse);
  } catch (error) {
    // Fallback if translation fails
    return new GatewayError(
      gatewayName,
      'ERROR_TRANSLATION_FAILED',
      `Failed to translate gateway error: ${error.message}`,
      502,
      'Please contact support.'
    );
  }
}

module.exports = {
  translateGatewayError,
  translateRazorpayError,
  translateStripeError,
  translatePayuError,
  translateUpiError,
  // Status mappers
  mapRazorpayStatusCode,
  mapStripeStatusCode,
  mapPayuStatusCode,
  mapUpiStatusCode,
};
