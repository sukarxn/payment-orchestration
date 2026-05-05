const {
  REDACTED,
  sanitizeGatewayResponse,
} = require('../../../src/utils/pii-sanitizer');

describe('sanitizeGatewayResponse', () => {
  test('redacts common sensitive gateway fields', () => {
    const sanitized = sanitizeGatewayResponse({
      status: 'authorized',
      customer_email: 'buyer@example.com',
      card_number: '4111111111111111',
      cvv: '123',
      apiKey: 'secret-key',
      bank_account: '1234567890',
      amount: 5000,
    });

    expect(sanitized).toEqual({
      status: 'authorized',
      customer_email: REDACTED,
      card_number: REDACTED,
      cvv: REDACTED,
      apiKey: REDACTED,
      bank_account: REDACTED,
      amount: 5000,
    });
  });

  test('redacts nested arrays and objects without mutating the input', () => {
    const input = {
      id: 'gw-1',
      customer: {
        name: 'Ada Lovelace',
        phone: '+91 98765 43210',
      },
      attempts: [
        { token: 'tok_abc', status: 'failed' },
        { gateway_ref: 'safe-ref', status: 'succeeded' },
      ],
    };

    const sanitized = sanitizeGatewayResponse(input);

    expect(sanitized).toEqual({
      id: 'gw-1',
      customer: {
        name: REDACTED,
        phone: REDACTED,
      },
      attempts: [
        { token: REDACTED, status: 'failed' },
        { gateway_ref: 'safe-ref', status: 'succeeded' },
      ],
    });
    expect(input.customer.name).toBe('Ada Lovelace');
    expect(input.attempts[0].token).toBe('tok_abc');
  });

  test('redacts sensitive string patterns even under neutral keys', () => {
    expect(sanitizeGatewayResponse({ value: 'person@example.com' }).value).toBe(REDACTED);
    expect(sanitizeGatewayResponse({ value: '4111 1111 1111 1111' }).value).toBe(REDACTED);
    expect(sanitizeGatewayResponse({ value: 'payer@upi' }).value).toBe(REDACTED);
  });
});
