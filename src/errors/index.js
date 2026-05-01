const AppError = require('./AppError');

class InvalidStateTransitionError extends AppError {
  constructor(fromState, toState, event) {
    super(
      'INVALID_STATE_TRANSITION',
      `Cannot transition from ${fromState} to ${toState} on event ${event}`,
      400,
      { fromState, toState, event }
    );
    this.name = 'InvalidStateTransitionError';
  }
}

class GatewayError extends AppError {
  constructor(gatewayName, message, details) {
    super(
      'GATEWAY_ERROR',
      `${gatewayName} gateway error: ${message}`,
      502,
      { gatewayName, ...details }
    );
    this.name = 'GatewayError';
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

module.exports = {
  AppError,
  InvalidStateTransitionError,
  GatewayError,
  IdempotencyError,
};
