jest.mock('../../../src/config/database', () => ({
  connect: jest.fn(),
}));

const pool = require('../../../src/config/database');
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
    const client = createClient([
      {},
      { rowCount: 1, rows: [{ id: 'txn-1', state: STATES.CREATED }] },
      { rowCount: 0, rows: [] },
      { rowCount: 1 },
      { rowCount: 1 },
      {},
    ]);

    pool.connect.mockResolvedValue(client);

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
    expect(client.query.mock.calls[3][0]).toContain('UPDATE transactions SET state = $1');
    expect(client.query.mock.calls[4][0]).toContain('INSERT INTO transaction_state_log');
    expect(client.query.mock.calls[4][1]).toEqual(expect.arrayContaining([
      'txn-1',
      STATES.CREATED,
      STATES.ROUTE_SELECTED,
      EVENTS.SELECT_ROUTE,
    ]));
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  test('returns an idempotent result for an existing applied transition', async () => {
    const client = createClient([
      {},
      { rowCount: 1, rows: [{ id: 'txn-1', state: STATES.CREATED }] },
      {
        rowCount: 1,
        rows: [{
          from_state: STATES.CREATED,
          to_state: STATES.ROUTE_SELECTED,
          event: EVENTS.SELECT_ROUTE,
        }],
      },
      {},
    ]);

    pool.connect.mockResolvedValue(client);

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
    })).resolves.toEqual({
      applied: false,
      idempotent: true,
      fromState: STATES.CREATED,
      toState: STATES.ROUTE_SELECTED,
    });

    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE transactions'))).toBe(false);
    expect(client.query.mock.calls.some(([sql]) => sql.includes('INSERT INTO transaction_state_log'))).toBe(false);
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('logs rejected invalid transitions and does not update the transaction', async () => {
    const client = createClient([
      {},
      { rowCount: 1, rows: [{ id: 'txn-1', state: STATES.CREATED }] },
      { rowCount: 0, rows: [] },
      { rowCount: 1 },
      {},
    ]);

    pool.connect.mockResolvedValue(client);

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.REFUND_REQUESTED,
      actor: 'USER',
    })).rejects.toBeInstanceOf(InvalidStateTransitionError);

    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE transactions'))).toBe(false);
    expect(client.query.mock.calls[3][0]).toContain('INSERT INTO transaction_state_log');
    expect(client.query.mock.calls[3][1]).toEqual(expect.arrayContaining([
      'txn-1',
      STATES.CREATED,
      null,
      EVENTS.REFUND_REQUESTED,
    ]));
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('throws TerminalStateError for attempts from terminal states', async () => {
    const client = createClient([
      {},
      { rowCount: 1, rows: [{ id: 'txn-1', state: STATES.REFUNDED }] },
      { rowCount: 0, rows: [] },
      { rowCount: 1 },
      {},
    ]);

    pool.connect.mockResolvedValue(client);

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.CAPTURE_SUCCESS,
    })).rejects.toBeInstanceOf(TerminalStateError);

    expect(client.query.mock.calls.some(([sql]) => sql.includes('UPDATE transactions'))).toBe(false);
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });

  test('rolls back unexpected database errors', async () => {
    const dbError = new Error('insert failed');
    const client = createClient([
      {},
      { rowCount: 1, rows: [{ id: 'txn-1', state: STATES.CREATED }] },
      { rowCount: 0, rows: [] },
      { rowCount: 1 },
      dbError,
      {},
    ]);

    pool.connect.mockResolvedValue(client);

    await expect(transitionTransaction({
      transactionId: 'txn-1',
      event: EVENTS.SELECT_ROUTE,
    })).rejects.toThrow('insert failed');

    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.release).toHaveBeenCalledTimes(1);
  });
});
