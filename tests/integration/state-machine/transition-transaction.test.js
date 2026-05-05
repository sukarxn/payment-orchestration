jest.mock('../../../src/config/database', () => ({
  connect: jest.fn(),
}));
jest.mock('../../../src/repositories/transaction.repo', () => ({
  findByIdForUpdate: jest.fn(),
  updateState: jest.fn(),
}));
jest.mock('../../../src/repositories/state-log.repo', () => ({
  findAppliedTransition: jest.fn(),
  insert: jest.fn(),
}));

const pool = require('../../../src/config/database');
const stateLogRepository = require('../../../src/repositories/state-log.repo');
const transactionRepository = require('../../../src/repositories/transaction.repo');
const {
  EVENTS,
  STATES,
  transitionTransaction,
} = require('../../../src/state-machine/machine');
const {
  InvalidStateTransitionError,
  TerminalStateError,
} = require('../../../src/errors');

function createClient(results = []) {
  const client = {
    query: jest.fn(),
    release: jest.fn(),
  };

  for (const result of results) {
    if (result instanceof Error) {
      client.query.mockRejectedValueOnce(result);
    } else {
      client.query.mockResolvedValueOnce(result);
    }
  }

  return client;
}

describe('transitionTransaction', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('updates transaction state and writes an applied audit log', async () => {
    const client = createClient([{}, {}]);

    pool.connect.mockResolvedValue(client);
    transactionRepository.findByIdForUpdate.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'txn-1', state: STATES.CREATED }],
    });
    stateLogRepository.findAppliedTransition.mockResolvedValue({
      rowCount: 0,
      rows: [],
    });
    transactionRepository.updateState.mockResolvedValue({ rowCount: 1 });
    stateLogRepository.insert.mockResolvedValue({ rowCount: 1 });

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
      actor: 'INTERNAL',
      metadata: { route: 'stripe' },
    })).resolves.toEqual({
      applied: true,
      idempotent: false,
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
    });

    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(transactionRepository.findByIdForUpdate).toHaveBeenCalledWith(client, 'txn-1');
    expect(stateLogRepository.findAppliedTransition).toHaveBeenCalledWith(client, {
      transactionId: 'txn-1',
      fromState: STATES.CREATED,
      event: EVENTS.SELECT_ROUTE,
    });
    expect(transactionRepository.updateState).toHaveBeenCalledWith(
      client,
      'txn-1',
      STATES.ROUTE_SELECTED
    );
    expect(stateLogRepository.insert).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        transactionId: 'txn-1',
        fromState: STATES.CREATED,
        toState: STATES.ROUTE_SELECTED,
        event: EVENTS.SELECT_ROUTE,
        status: 'APPLIED',
      })
    );
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('returns an idempotent result for an existing applied transition', async () => {
    const client = createClient([{}, {}]);

    pool.connect.mockResolvedValue(client);
    transactionRepository.findByIdForUpdate.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'txn-1', state: STATES.CREATED }],
    });
    stateLogRepository.findAppliedTransition.mockResolvedValue({
      rowCount: 1,
      rows: [{
        fromState: STATES.CREATED,
        toState: STATES.ROUTE_SELECTED,
        event: EVENTS.SELECT_ROUTE,
      }],
    });

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
    })).resolves.toEqual({
      applied: false,
      idempotent: true,
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
    });

    expect(transactionRepository.updateState).not.toHaveBeenCalled();
    expect(stateLogRepository.insert).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('logs rejected invalid transitions and does not update the transaction', async () => {
    const client = createClient([{}, {}]);

    pool.connect.mockResolvedValue(client);
    transactionRepository.findByIdForUpdate.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'txn-1', state: STATES.CREATED }],
    });
    stateLogRepository.findAppliedTransition.mockResolvedValue({
      rowCount: 0,
      rows: [],
    });
    stateLogRepository.insert.mockResolvedValue({ rowCount: 1 });

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.REFUND_REQUESTED,
      actor: 'USER',
    })).rejects.toBeInstanceOf(InvalidStateTransitionError);

    expect(transactionRepository.updateState).not.toHaveBeenCalled();
    expect(stateLogRepository.insert).toHaveBeenCalledWith(
      client,
      expect.objectContaining({
        transactionId: 'txn-1',
        fromState: STATES.CREATED,
        toState: null,
        event: EVENTS.REFUND_REQUESTED,
        status: 'REJECTED',
      })
    );
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('throws TerminalStateError for attempts from terminal states', async () => {
    const client = createClient([{}, {}]);

    pool.connect.mockResolvedValue(client);
    transactionRepository.findByIdForUpdate.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'txn-1', state: STATES.REFUNDED }],
    });
    stateLogRepository.findAppliedTransition.mockResolvedValue({
      rowCount: 0,
      rows: [],
    });
    stateLogRepository.insert.mockResolvedValue({ rowCount: 1 });

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.CAPTURE_SUCCESS,
    })).rejects.toBeInstanceOf(TerminalStateError);

    expect(transactionRepository.updateState).not.toHaveBeenCalled();
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('rolls back unexpected database errors', async () => {
    const dbError = new Error('insert failed');
    const client = createClient([{}, {}]);

    pool.connect.mockResolvedValue(client);
    transactionRepository.findByIdForUpdate.mockResolvedValue({
      rowCount: 1,
      rows: [{ id: 'txn-1', state: STATES.CREATED }],
    });
    stateLogRepository.findAppliedTransition.mockResolvedValue({
      rowCount: 0,
      rows: [],
    });
    transactionRepository.updateState.mockResolvedValue({ rowCount: 1 });
    stateLogRepository.insert.mockRejectedValue(dbError);

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
    })).rejects.toThrow('insert failed');

    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
