const PayUAdapter = require('../../../src/gateways/payu.gateway');

describe('PayUAdapter', () => {
  test('supports the shared mock scenarios', () => {
    expect(PayUAdapter.SUPPORTED_SCENARIOS).toEqual([
      'success',
      'timeout',
      '5xx',
      'decline',
      'rate_limit',
    ]);
  });

  test('simulates a successful refund response', async () => {
    const adapter = new PayUAdapter();

    await expect(adapter.refund({
      transactionId: 'txn-3',
      amountPaise: '1200',
      currency: 'INR',
    })).resolves.toEqual(expect.objectContaining({
      ok: true,
      gateway: 'payu',
      operation: 'refund',
      status: 'refunded',
      gatewayReference: 'payu_refund_txn-3',
    }));
  });

  test('supports configured delay and timeout simulation', async () => {
    jest.useFakeTimers();
    const adapter = new PayUAdapter({
      config: {
        delaysMs: { authorize: 10 },
        scenarios: { authorize: 'timeout' },
      },
    });

    const promise = adapter.authorize({ transactionId: 'txn-3' });
    const settled = jest.fn();
    promise.catch(settled);

    await jest.advanceTimersByTimeAsync(9);
    expect(settled).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    await expect(promise).rejects.toMatchObject({
      details: expect.objectContaining({
        gateway: 'payu',
        gateway_error_description: expect.objectContaining({
          operation: 'authorize',
          scenario: 'timeout',
          statusCode: 504,
        }),
      }),
    });

    jest.useRealTimers();
  });
});
