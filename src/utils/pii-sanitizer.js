const REDACTED = '[REDACTED]';

const SENSITIVE_KEY_PATTERNS = [
  /account/i,
  /address/i,
  /api[_-]?key/i,
  /bank/i,
  /card/i,
  /cvv/i,
  /cvc/i,
  /email/i,
  /mobile/i,
  /name/i,
  /pan/i,
  /password/i,
  /phone/i,
  /secret/i,
  /token/i,
  /upi/i,
  /vpa/i,
];

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?\d[\d\s().-]{7,}\d$/;
const CARD_LIKE_PATTERN = /(?:\d[ -]*?){13,19}/;
const UPI_PATTERN = /^[a-zA-Z0-9.\-_]{2,}@[a-zA-Z]{2,}$/;

function isPlainObject(value) {
  return Object.prototype.toString.call(value) === '[object Object]';
}

function isSensitiveKey(key) {
  return SENSITIVE_KEY_PATTERNS.some(pattern => pattern.test(key));
}

function isSensitiveString(value) {
  return (
    EMAIL_PATTERN.test(value) ||
    PHONE_PATTERN.test(value) ||
    CARD_LIKE_PATTERN.test(value) ||
    UPI_PATTERN.test(value)
  );
}

function sanitizeGatewayResponse(value, parentKey = '') {
  if (value === null || value === undefined) {
    return value;
  }

  if (isSensitiveKey(parentKey)) {
    return REDACTED;
  }

  if (Array.isArray(value)) {
    return value.map(item => sanitizeGatewayResponse(item, parentKey));
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        sanitizeGatewayResponse(nestedValue, key),
      ])
    );
  }

  if (typeof value === 'string' && isSensitiveString(value)) {
    return REDACTED;
  }

  return value;
}

module.exports = {
  REDACTED,
  sanitizeGatewayResponse,
};
