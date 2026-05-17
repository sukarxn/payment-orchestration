const {
  ConcurrentModificationError,
  InvalidStateTransitionError,
  TerminalStateError,
} = require('../errors');
const stateLogRepository = require('../repositories/state-log.repo');
const TransactionRepository = require('../repositories/transaction.repo');
const { EVENTS } = require('./events');
const { STATES, TERMINAL_STATES } = require('./states');
const { TRANSITIONS } = require('./transitions');

const CONCURRENCY_ERROR_CODES = new Set(['40001', '40P01', '55P03']);

function getPool() {
  return require('../config/database');
}

function getTransactionRepository() {
  if (typeof TransactionRepository.findByIdForUpdate === 'function') {
    return TransactionRepository;
  }

  return new TransactionRepository(getPool());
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
  const manageTransaction = !suppliedClient;

  try {
    if (manageTransaction) {
      await client.query('BEGIN');
    }

    const transactionRepository = getTransactionRepository();
    const transactionResult = await transactionRepository.findByIdForUpdate(client, transactionId);

    if (transactionResult.rowCount === 0) {
      if (manageTransaction) {
        await client.query('ROLLBACK');
      }
      throw new InvalidStateTransitionError(null, event, null, {
        transactionId,
        reason: 'Transaction not found',
      });
    }

    const fromState = transactionResult.rows[0].state;

    const existingLogResult = await stateLogRepository.findAppliedTransition(client, {
      transactionId,
      fromState,
      event,
    });

    if (existingLogResult.rowCount > 0) {
      if (manageTransaction) {
        await client.query('COMMIT');
      }

      return {
        applied: false,
        idempotent: true,
        fromState: existingLogResult.rows[0].fromState,
        toState: existingLogResult.rows[0].toState,
      };
    }

    const toState = getNextState(fromState, event);

    if (!toState) {
      const transitionError = buildTransitionError(fromState, event);

      await stateLogRepository.insert(client, {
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
      if (manageTransaction) {
        await client.query('COMMIT');
      }

      throw transitionError;
    }

    await transactionRepository.updateState(client, transactionId, toState);

    await stateLogRepository.insert(client, {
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

    if (manageTransaction) {
      await client.query('COMMIT');
    }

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

    if (manageTransaction) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // Preserve the original failure for callers.
      }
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
