const {
  ConcurrentModificationError,
  InvalidStateTransitionError,
  TerminalStateError,
} = require('../errors');
const { EVENTS } = require('./events');
const { STATES, TERMINAL_STATES } = require('./states');
const { TRANSITIONS } = require('./transitions');

const CONCURRENCY_ERROR_CODES = new Set(['40001', '40P01', '55P03']);

function getPool() {
  return require('../config/database');
}

function isTerminalState(state) {
  return TERMINAL_STATES.includes(state);
}

function getNextState(fromState, event) {
  return TRANSITIONS[fromState]?.[event] || null;
}

function canTransition(fromState, event) {
  return Boolean(getNextState(fromState, event));
}

function buildTransitionError(fromState, event) {
  if (isTerminalState(fromState)) {
    return new TerminalStateError(fromState, event);
  }

  return new InvalidStateTransitionError(fromState, event);
}

function mapConcurrencyError(error) {
  if (CONCURRENCY_ERROR_CODES.has(error?.code)) {
    return new ConcurrentModificationError(error.message, { causeCode: error.code });
  }

  return error;
}

async function insertStateLog(client, {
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
  await client.query(
    `INSERT INTO transaction_state_log (
      transaction_id,
      from_state,
      to_state,
      event,
      gateway_reference,
      gateway_response,
      metadata,
      created_by,
      status,
      actor,
      error_code,
      error_message,
      idempotency_key
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      transactionId,
      fromState,
      toState,
      event,
      gatewayReference || null,
      gatewayResponse || null,
      metadata || null,
      actor || null,
      status,
      actor || null,
      error?.code || null,
      error?.message || null,
      idempotencyKey || null,
    ]
  );
}

async function transitionTransaction(input) {
  const {
    transactionId,
    event,
    actor = 'INTERNAL',
    gatewayReference,
    gatewayResponse,
    metadata,
    idempotencyKey,
  } = input;
  const suppliedClient = input.client;
  const client = suppliedClient || await getPool().connect();

  try {
    await client.query('BEGIN');

    const transactionResult = await client.query(
      'SELECT id, state FROM transactions WHERE id = $1 FOR UPDATE',
      [transactionId]
    );

    if (transactionResult.rowCount === 0) {
      await client.query('ROLLBACK');
      throw new InvalidStateTransitionError(null, event, null, {
        transactionId,
        reason: 'Transaction not found',
      });
    }

    const fromState = transactionResult.rows[0].state;

    const existingLogResult = await client.query(
      `SELECT from_state, to_state, event
       FROM transaction_state_log
       WHERE transaction_id = $1
         AND from_state = $2
         AND event = $3
         AND status = 'APPLIED'
       ORDER BY created_at ASC
       LIMIT 1`,
      [transactionId, fromState, event]
    );

    if (existingLogResult.rowCount > 0) {
      await client.query('COMMIT');

      return {
        applied: false,
        idempotent: true,
        fromState: existingLogResult.rows[0].from_state,
        toState: existingLogResult.rows[0].to_state,
      };
    }

    const toState = getNextState(fromState, event);

    if (!toState) {
      const transitionError = buildTransitionError(fromState, event);

      await insertStateLog(client, {
        transactionId,
        fromState,
        toState: null,
        event,
        status: 'REJECTED',
        actor,
        gatewayReference,
        gatewayResponse,
        metadata,
        idempotencyKey,
        error: transitionError,
      });
      await client.query('COMMIT');

      throw transitionError;
    }

    await client.query(
      'UPDATE transactions SET state = $1, updated_at = NOW() WHERE id = $2',
      [toState, transactionId]
    );

    await insertStateLog(client, {
      transactionId,
      fromState,
      toState,
      event,
      status: 'APPLIED',
      actor,
      gatewayReference,
      gatewayResponse,
      metadata,
      idempotencyKey,
    });

    await client.query('COMMIT');

    return {
      applied: true,
      idempotent: false,
      fromState,
      toState,
    };
  } catch (error) {
    if (error instanceof TerminalStateError) {
      throw error;
    }

    if (error instanceof InvalidStateTransitionError) {
      throw error;
    }

    try {
      await client.query('ROLLBACK');
    } catch (_) {
      // Preserve the original failure for callers.
    }

    throw mapConcurrencyError(error);
  } finally {
    if (!suppliedClient) {
      client.release();
    }
  }
}

module.exports = {
  EVENTS,
  STATES,
  TRANSITIONS,
  canTransition,
  getNextState,
  isTerminalState,
  transitionTransaction,
};
