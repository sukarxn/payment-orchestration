const UPIAdapter = require('../../../src/gateways/upi.gateway');

describe('UPIAdapter', () => {
  test('simulates collect flow on authorize', async () => {
    const adapter = new UPIAdapter();

    await expect(adapter.authorize({
      transactionId: 'txn-4',
      amountPaise: '2500',
      upiId: 'buyer@upi',
    })).resolves.toEqual(expect.objectContaining({
      ok: true,
      gateway: 'upi',
      operation: 'authorize',
      status: 'collect_pending',
      response: expect.objectContaining({
        flow: 'collect',
        upiId: 'buyer@upi',
      }),
    }));
  });

  test('simulates verify as the follow-up authorization step', async () => {
    const adapter = new UPIAdapter();

    await expect(adapter.verify({ transactionId: 'txn-4' })).resolves.toEqual(
      expect.objectContaining({
        ok: true,
        gateway: 'upi',
        operation: 'verify',
        status: 'authorized',
      })
    );
  });

  test('simulates decline and rate limit outcomes', async () => {
    const adapter = new UPIAdapter();

    await expect(
      adapter.authorize({ transactionId: 'txn-4' }, { scenario: 'decline' })
    ).resolves.toEqual(expect.objectContaining({
      ok: false,
      status: 'declined',
    }));

    await expect(
      adapter.verify({ transactionId: 'txn-4' }, { scenario: 'rate_limit' })
    ).rejects.toMatchObject({
      details: expect.objectContaining({
        gateway: 'upi',
        gateway_error_description: expect.objectContaining({
          operation: 'verify',
          scenario: 'rate_limit',
          statusCode: 429,
        }),
      }),
    });
  });
});
