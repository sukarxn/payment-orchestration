const PaymentGateway = require('../../../src/gateways/base.gateway');

describe('PaymentGateway', () => {
  test('requires a gateway name', () => {
    expect(() => new PaymentGateway()).toThrow('PaymentGateway requires gatewayName');
  });

  test('stores gateway metadata for subclasses', () => {
    const gateway = new PaymentGateway({
      gatewayName: 'mock-gateway',
      config: { timeoutMs: 2500 },
    });

    expect(gateway.getName()).toBe('mock-gateway');
    expect(gateway.getConfig()).toEqual({ timeoutMs: 2500 });
  });

  test('enforces authorize implementation', async () => {
    const gateway = new PaymentGateway({ gatewayName: 'mock-gateway' });

    await expect(gateway.authorize()).rejects.toThrow(
      'mock-gateway gateway adapter must implement authorize()'
    );
  });

  test('enforces capture implementation', async () => {
    const gateway = new PaymentGateway({ gatewayName: 'mock-gateway' });

    await expect(gateway.capture()).rejects.toThrow(
      'mock-gateway gateway adapter must implement capture()'
    );
  });

  test('enforces refund implementation', async () => {
    const gateway = new PaymentGateway({ gatewayName: 'mock-gateway' });

    await expect(gateway.refund()).rejects.toThrow(
      'mock-gateway gateway adapter must implement refund()'
    );
  });

  test('enforces void implementation', async () => {
    const gateway = new PaymentGateway({ gatewayName: 'mock-gateway' });

    await expect(gateway.void()).rejects.toThrow(
      'mock-gateway gateway adapter must implement void()'
    );
  });

  test('enforces verify implementation', async () => {
    const gateway = new PaymentGateway({ gatewayName: 'mock-gateway' });

    await expect(gateway.verify()).rejects.toThrow(
      'mock-gateway gateway adapter must implement verify()'
    );
  });
});
