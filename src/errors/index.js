const AppError = require('./AppError');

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
  ConcurrentModificationError,
  InvalidStateTransitionError,
  TerminalStateError,
  GatewayError,
  IdempotencyError,
};
