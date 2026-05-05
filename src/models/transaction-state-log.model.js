const { sanitizeGatewayResponse } = require('../utils/pii-sanitizer');

const VALID_STATUSES = Object.freeze(['APPLIED', 'REJECTED']);

function requireValue(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    throw new TypeError(`TransactionStateLog requires ${fieldName}`);
  }
}

class TransactionStateLog {
  constructor({
    id = null,
    transactionId,
    fromState = null,
    toState = null,
    event,
    gatewayReference = null,
    gatewayResponse = null,
    metadata = null,
    createdBy = null,
    status = 'APPLIED',
    actor = null,
    errorCode = null,
    errorMessage = null,
    idempotencyKey = null,
    createdAt = null,
  }) {
    requireValue(transactionId, 'transactionId');
    requireValue(event, 'event');
    requireValue(status, 'status');

    if (!VALID_STATUSES.includes(status)) {
      throw new TypeError(`TransactionStateLog status must be one of ${VALID_STATUSES.join(', ')}`);
    }

    if (status === 'APPLIED') {
      requireValue(toState, 'toState');
    }

    this.id = id;
    this.transactionId = transactionId;
    this.fromState = fromState;
    this.toState = toState;
    this.event = event;
    this.gatewayReference = gatewayReference;
    this.gatewayResponse = sanitizeGatewayResponse(gatewayResponse);
    this.metadata = metadata;
    this.createdBy = createdBy || actor;
    this.status = status;
    this.actor = actor;
    this.errorCode = errorCode;
    this.errorMessage = errorMessage;
    this.idempotencyKey = idempotencyKey;
    this.createdAt = createdAt;

    Object.freeze(this);
  }

  static fromTransition({
    transactionId,
    fromState,
    toState,
    event,
    status,
    actor,
    gatewayReference,
    gatewayResponse,
    metadata,
    idempotencyKey,
    error,
  }) {
    return new TransactionStateLog({
      transactionId,
      fromState,
      toState,
      event,
      status,
      actor,
      createdBy: actor,
      gatewayReference,
      gatewayResponse,
      metadata,
      idempotencyKey,
      errorCode: error?.code || null,
      errorMessage: error?.message || null,
    });
  }

  static fromRow(row) {
    return new TransactionStateLog({
      id: row.id,
      transactionId: row.transaction_id,
      fromState: row.from_state,
      toState: row.to_state,
      event: row.event,
      gatewayReference: row.gateway_reference,
      gatewayResponse: row.gateway_response,
      metadata: row.metadata,
      createdBy: row.created_by,
      status: row.status || 'APPLIED',
      actor: row.actor,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      idempotencyKey: row.idempotency_key,
      createdAt: row.created_at,
    });
  }

  toPersistence() {
    return {
      id: this.id,
      transaction_id: this.transactionId,
      from_state: this.fromState,
      to_state: this.toState,
      event: this.event,
      gateway_reference: this.gatewayReference,
      gateway_response: this.gatewayResponse,
      metadata: this.metadata,
      created_by: this.createdBy,
      status: this.status,
      actor: this.actor,
      error_code: this.errorCode,
      error_message: this.errorMessage,
      idempotency_key: this.idempotencyKey,
      created_at: this.createdAt,
    };
  }
}

TransactionStateLog.VALID_STATUSES = VALID_STATUSES;

module.exports = TransactionStateLog;
