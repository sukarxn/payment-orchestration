const TransactionStateLog = require('../../../src/models/transaction-state-log.model');
const { EVENTS } = require('../../../src/state-machine/events');
const { STATES } = require('../../../src/state-machine/states');

describe('TransactionStateLog model', () => {
  test('normalizes state-log schema fields from a database row', () => {
    const log = TransactionStateLog.fromRow({
      id: 'log-1',
      transaction_id: 'txn-1',
      from_state: STATES.CREATED,
      to_state: STATES.ROUTE_SELECTED,
      event: EVENTS.SELECT_ROUTE,
      gateway_reference: 'gw-1',
      gateway_response: { status: 'ok', email: 'buyer@example.com' },
      metadata: { route: 'stripe' },
      created_by: 'INTERNAL',
      status: 'APPLIED',
      actor: 'INTERNAL',
      error_code: null,
      error_message: null,
      idempotency_key: 'idem-1',
      created_at: new Date('2026-05-05T00:00:00.000Z'),
    });

    expect(log).toEqual(expect.objectContaining({
      id: 'log-1',
      transactionId: 'txn-1',
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
      event: EVENTS.SELECT_ROUTE,
      gatewayReference: 'gw-1',
      gatewayResponse: { status: 'ok', email: '[REDACTED]' },
      metadata: { route: 'stripe' },
      createdBy: 'INTERNAL',
      status: 'APPLIED',
      actor: 'INTERNAL',
      idempotencyKey: 'idem-1',
    }));
  });

  test('requires transactionId, event, status, and toState for applied logs', () => {
    expect(() => new TransactionStateLog({
      event: EVENTS.SELECT_ROUTE,
      status: 'APPLIED',
      toState: STATES.ROUTE_SELECTED,
    })).toThrow('TransactionStateLog requires transactionId');

    expect(() => new TransactionStateLog({
      transactionId: 'txn-1',
      status: 'APPLIED',
      toState: STATES.ROUTE_SELECTED,
    })).toThrow('TransactionStateLog requires event');

    expect(() => new TransactionStateLog({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
      status: 'APPLIED',
    })).toThrow('TransactionStateLog requires toState');
  });

  test('allows rejected audit records with null toState', () => {
    const log = TransactionStateLog.fromTransition({
      transactionId: 'txn-1',
      fromState: STATES.CREATED,
      toState: null,
      event: EVENTS.REFUND_REQUESTED,
      status: 'REJECTED',
      actor: 'USER',
      error: {
        code: 'INVALID_STATE_TRANSITION',
        message: 'Cannot transition from CREATED on event REFUND_REQUESTED',
      },
    });

    expect(log.toState).toBeNull();
    expect(log.status).toBe('REJECTED');
    expect(log.errorCode).toBe('INVALID_STATE_TRANSITION');
  });

  test('is immutable after construction', () => {
    const log = new TransactionStateLog({
      transactionId: 'txn-1',
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
      event: EVENTS.SELECT_ROUTE,
      status: 'APPLIED',
    });

    expect(Object.isFrozen(log)).toBe(true);
    expect(() => {
      log.status = 'REJECTED';
    }).not.toThrow();
    expect(log.status).toBe('APPLIED');
  });

  test('serializes back to persistence field names', () => {
    const log = new TransactionStateLog({
      transactionId: 'txn-1',
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
      event: EVENTS.SELECT_ROUTE,
      status: 'APPLIED',
      actor: 'INTERNAL',
    });

    expect(log.toPersistence()).toEqual(expect.objectContaining({
      transaction_id: 'txn-1',
      from_state: STATES.CREATED,
      to_state: STATES.ROUTE_SELECTED,
      event: EVENTS.SELECT_ROUTE,
      status: 'APPLIED',
      actor: 'INTERNAL',
      created_by: 'INTERNAL',
    }));
  });
});
