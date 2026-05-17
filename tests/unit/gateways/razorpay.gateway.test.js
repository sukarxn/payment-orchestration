const { GatewayError } = require('../../../src/errors');
const RazorpayAdapter = require('../../../src/gateways/razorpay.gateway');

describe('RazorpayAdapter', () => {
  test('inherits the shared gateway contract', () => {
    const adapter = new RazorpayAdapter();

    expect(adapter.getName()).toBe('razorpay');
    expect(RazorpayAdapter.SUPPORTED_SCENARIOS).toEqual([
      'success',
      'timeout',
      '5xx',
      'decline',
      'rate_limit',
    ]);
  });

  test('simulates a successful authorize response', async () => {
    const adapter = new RazorpayAdapter();

    await expect(adapter.authorize({
      transactionId: 'txn-1',
      amountPaise: '5000',
      currency: 'INR',
    })).resolves.toEqual({
      ok: true,
      gateway: 'razorpay',
      operation: 'authorize',
      status: 'authorized',
      gatewayReference: 'razorpay_authorize_txn-1',
      response: {
        id: 'razorpay_authorize_txn-1',
        entity: 'event',
        status: 'authorized',
        amountPaise: '5000',
        currency: 'INR',
      },
    });
  });

  test('simulates a declined authorize response without throwing', async () => {
    const adapter = new RazorpayAdapter({
      config: { scenario: 'decline' },
    });

    await expect(adapter.authorize({
      transactionId: 'txn-1',
      amountPaise: '5000',
    })).resolves.toEqual(expect.objectContaining({
      ok: false,
      gateway: 'razorpay',
      operation: 'authorize',
      status: 'declined',
    }));
  });

  test('simulates timeout errors as retryable gateway errors', async () => {
    const adapter = new RazorpayAdapter({
      config: { scenarios: { authorize: 'timeout' } },
    });

    await expect(adapter.authorize({ transactionId: 'txn-1' })).rejects.toMatchObject({
      name: 'GatewayError',
      code: 'GATEWAY_ERROR',
      statusCode: 502,
      details: expect.objectContaining({
        gatewayName: 'razorpay',
        operation: 'authorize',
        scenario: 'timeout',
        retryable: true,
        statusCode: 504,
      }),
    });
  });

  test('simulates upstream 5xx responses', async () => {
    const adapter = new RazorpayAdapter();

    await expect(
      adapter.capture({ transactionId: 'txn-1' }, { scenario: '5xx' })
    ).rejects.toBeInstanceOf(GatewayError);
  });

  test('simulates rate limiting responses', async () => {
    const adapter = new RazorpayAdapter();

    await expect(
      adapter.refund({ transactionId: 'txn-1' }, { scenario: 'rate_limit' })
    ).rejects.toMatchObject({
      details: expect.objectContaining({
        gateway: 'razorpay',
        gateway_error_description: expect.objectContaining({
          operation: 'refund',
          scenario: 'rate_limit',
          statusCode: 429,
        }),
      }),
    });
  });

  test('supports configurable response delays', async () => {
    jest.useFakeTimers();
    const adapter = new RazorpayAdapter({
      config: { delaysMs: { verify: 25 } },
    });

    const promise = adapter.verify({ transactionId: 'txn-1' });
    const settled = jest.fn();
    promise.then(settled);

    await jest.advanceTimersByTimeAsync(24);
    expect(settled).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await expect(promise).resolves.toEqual(expect.objectContaining({
      ok: true,
      operation: 'verify',
      status: 'verified',
    }));

    jest.useRealTimers();
  });

  test('rejects unsupported scenarios early', async () => {
    const adapter = new RazorpayAdapter();

    await expect(
      adapter.authorize({ transactionId: 'txn-1' }, { scenario: 'unknown' })
    ).rejects.toThrow('Unsupported Razorpay scenario "unknown" for authorize');
  });
});
