const { GatewayError } = require('../../../src/errors');
const StripeAdapter = require('../../../src/gateways/stripe.gateway');

describe('StripeAdapter', () => {
  test('simulates a successful authorize response', async () => {
    const adapter = new StripeAdapter();

    await expect(adapter.authorize({
      transactionId: 'txn-2',
      amountPaise: '9000',
      currency: 'USD',
    })).resolves.toEqual(expect.objectContaining({
      ok: true,
      gateway: 'stripe',
      operation: 'authorize',
      status: 'authorized',
      gatewayReference: 'stripe_authorize_txn-2',
    }));
  });

  test('simulates decline responses', async () => {
    const adapter = new StripeAdapter({
      config: { scenario: 'decline' },
    });

    await expect(adapter.capture({ transactionId: 'txn-2' })).resolves.toEqual(
      expect.objectContaining({
        ok: false,
        gateway: 'stripe',
        operation: 'capture',
        status: 'declined',
      })
    );
  });

  test('simulates retryable upstream errors', async () => {
    const adapter = new StripeAdapter();

    await expect(
      adapter.authorize({ transactionId: 'txn-2' }, { scenario: '5xx' })
    ).rejects.toBeInstanceOf(GatewayError);

    await expect(
      adapter.refund({ transactionId: 'txn-2' }, { scenario: 'rate_limit' })
    ).rejects.toMatchObject({
      details: expect.objectContaining({
        gateway: 'stripe',
        gateway_error_description: expect.objectContaining({
          operation: 'refund',
          scenario: 'rate_limit',
          retryable: true,
        }),
      }),
    });
  });
});
