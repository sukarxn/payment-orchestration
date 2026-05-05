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
const PayUAdapter = require('../../../src/gateways/payu.gateway');
const RazorpayAdapter = require('../../../src/gateways/razorpay.gateway');
const StripeAdapter = require('../../../src/gateways/stripe.gateway');
const UPIAdapter = require('../../../src/gateways/upi.gateway');
const { GatewayError } = require('../../../src/errors');
const {
  EVENTS,
  STATES,
  transitionTransaction,
} = require('../../../src/state-machine/machine');
const Transaction = require('../../../src/models/transaction.model');

function createClient() {
  return {
    query: jest.fn().mockResolvedValue({}),
    release: jest.fn(),
  };
}

function buildTransaction(state) {
  return new Transaction({
    id: 'txn-gateway',
    merchantId: 'merchant-1',
    merchantOrderId: 'order-1',
    amountPaise: '5000',
    currency: 'INR',
    state,
  });
}

function createHarness(initialState) {
  const client = createClient();
  const logs = [];
  let currentTransaction = buildTransaction(initialState);

  pool.connect.mockResolvedValue(client);
  transactionRepository.findByIdForUpdate.mockImplementation(async () => ({
    rowCount: 1,
    rows: [currentTransaction],
  }));
  transactionRepository.updateState.mockImplementation(async (_client, _id, nextState) => {
    currentTransaction = new Transaction({
      ...currentTransaction,
      state: nextState,
    });

    return { rowCount: 1 };
  });
  stateLogRepository.findAppliedTransition.mockResolvedValue({
    rowCount: 0,
    rows: [],
  });
  stateLogRepository.insert.mockImplementation(async (_client, input) => {
    logs.push(input);
    return { rowCount: 1 };
  });

  return {
    client,
    getState: () => currentTransaction.state,
    getLogs: () => logs,
  };
}

async function applyTransition(transactionId, event, metadata = {}) {
  return transitionTransaction({
    transactionId,
    event,
    actor: 'INTERNAL',
    metadata,
  });
}

async function runGatewayAuthFlow(adapter, {
  scenario = 'success',
  initialState = STATES.ROUTE_SELECTED,
  paymentPayload = {},
} = {}) {
  const harness = createHarness(initialState);

  await applyTransition('txn-gateway', EVENTS.AUTH_REQUESTED, {
    gateway: adapter.getName(),
  });

  let gatewayResult;

  try {
    gatewayResult = await adapter.authorize({
      transactionId: 'txn-gateway',
      amountPaise: '5000',
      currency: 'INR',
      ...paymentPayload,
    }, { scenario });
  } catch (error) {
    if (!(error instanceof GatewayError)) {
      throw error;
    }

    const event = error.details.scenario === 'timeout'
      ? EVENTS.AUTH_TIMEOUT
      : EVENTS.AUTH_FAILURE;

    await applyTransition('txn-gateway', event, {
      gateway: adapter.getName(),
      scenario: error.details.scenario,
    });

    return {
      harness,
      gatewayError: error,
      gatewayResult: null,
    };
  }

  if (gatewayResult.ok === false) {
    await applyTransition('txn-gateway', EVENTS.AUTH_FAILURE, {
      gateway: adapter.getName(),
      scenario,
    });
  } else if (adapter.getName() === 'upi' && gatewayResult.status === 'collect_pending') {
    // UPI collect flow stays in AUTH_INITIATED until verify confirms authorization.
  } else {
    await applyTransition('txn-gateway', EVENTS.AUTH_SUCCESS, {
      gateway: adapter.getName(),
      scenario,
    });
  }

  return {
    harness,
    gatewayError: null,
    gatewayResult,
  };
}

describe('gateway adapter integration with FSM transitions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('Razorpay success advances ROUTE_SELECTED to AUTHORISED', async () => {
    const adapter = new RazorpayAdapter();
    const { harness, gatewayResult } = await runGatewayAuthFlow(adapter);

    expect(gatewayResult).toEqual(expect.objectContaining({
      ok: true,
      gateway: 'razorpay',
      status: 'authorized',
    }));
    expect(harness.getState()).toBe(STATES.AUTHORISED);
    expect(harness.getLogs().map(log => log.event)).toEqual([
      EVENTS.AUTH_REQUESTED,
      EVENTS.AUTH_SUCCESS,
    ]);
  });

  test('Stripe decline advances AUTH_INITIATED to AUTH_FAILED', async () => {
    const adapter = new StripeAdapter();
    const { harness, gatewayResult } = await runGatewayAuthFlow(adapter, {
      scenario: 'decline',
    });

    expect(gatewayResult).toEqual(expect.objectContaining({
      ok: false,
      gateway: 'stripe',
      status: 'declined',
    }));
    expect(harness.getState()).toBe(STATES.AUTH_FAILED);
    expect(harness.getLogs().at(-1)).toEqual(expect.objectContaining({
      event: EVENTS.AUTH_FAILURE,
      toState: STATES.AUTH_FAILED,
      status: 'APPLIED',
    }));
  });

  test('PayU timeout advances AUTH_INITIATED to AUTH_TIMEOUT', async () => {
    const adapter = new PayUAdapter();
    const { harness, gatewayError } = await runGatewayAuthFlow(adapter, {
      scenario: 'timeout',
    });

    expect(gatewayError).toBeInstanceOf(GatewayError);
    expect(gatewayError.details).toEqual(expect.objectContaining({
      scenario: 'timeout',
      statusCode: 504,
    }));
    expect(harness.getState()).toBe(STATES.AUTH_TIMEOUT);
    expect(harness.getLogs().at(-1)).toEqual(expect.objectContaining({
      event: EVENTS.AUTH_TIMEOUT,
      toState: STATES.AUTH_TIMEOUT,
    }));
  });

  test('Razorpay capture success advances AUTHORISED to CAPTURED', async () => {
    const adapter = new RazorpayAdapter();
    const harness = createHarness(STATES.AUTHORISED);

    await applyTransition('txn-gateway', EVENTS.CAPTURE_REQUESTED, {
      gateway: adapter.getName(),
    });
    const gatewayResult = await adapter.capture({
      transactionId: 'txn-gateway',
      amountPaise: '5000',
      currency: 'INR',
    });
    await applyTransition('txn-gateway', EVENTS.CAPTURE_SUCCESS, {
      gateway: adapter.getName(),
      gatewayReference: gatewayResult.gatewayReference,
    });

    expect(harness.getState()).toBe(STATES.CAPTURED);
    expect(harness.getLogs().map(log => log.event)).toEqual([
      EVENTS.CAPTURE_REQUESTED,
      EVENTS.CAPTURE_SUCCESS,
    ]);
  });

  test('Stripe refund success advances CAPTURED to REFUNDED', async () => {
    const adapter = new StripeAdapter();
    const harness = createHarness(STATES.CAPTURED);

    await applyTransition('txn-gateway', EVENTS.REFUND_REQUESTED, {
      gateway: adapter.getName(),
    });
    const gatewayResult = await adapter.refund({
      transactionId: 'txn-gateway',
      amountPaise: '5000',
      currency: 'INR',
    });
    await applyTransition('txn-gateway', EVENTS.REFUND_SUCCESS, {
      gateway: adapter.getName(),
      gatewayReference: gatewayResult.gatewayReference,
    });

    expect(harness.getState()).toBe(STATES.REFUNDED);
    expect(harness.getLogs().map(log => log.event)).toEqual([
      EVENTS.REFUND_REQUESTED,
      EVENTS.REFUND_SUCCESS,
    ]);
  });

  test('UPI collect flow stays AUTH_INITIATED until verify confirms authorization', async () => {
    const adapter = new UPIAdapter();
    const { harness, gatewayResult } = await runGatewayAuthFlow(adapter, {
      paymentPayload: { upiId: 'buyer@upi' },
    });

    expect(gatewayResult).toEqual(expect.objectContaining({
      ok: true,
      gateway: 'upi',
      status: 'collect_pending',
      response: expect.objectContaining({
        flow: 'collect',
        upiId: 'buyer@upi',
      }),
    }));
    expect(harness.getState()).toBe(STATES.AUTH_INITIATED);

    const verifyResult = await adapter.verify({
      transactionId: 'txn-gateway',
      upiId: 'buyer@upi',
    });
    await applyTransition('txn-gateway', EVENTS.AUTH_SUCCESS, {
      gateway: adapter.getName(),
      gatewayReference: verifyResult.gatewayReference,
    });

    expect(harness.getState()).toBe(STATES.AUTHORISED);
    expect(harness.getLogs().map(log => log.event)).toEqual([
      EVENTS.AUTH_REQUESTED,
      EVENTS.AUTH_SUCCESS,
    ]);
  });
});
