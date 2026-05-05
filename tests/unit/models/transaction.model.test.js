const Transaction = require('../../../src/models/transaction.model');
const { STATES } = require('../../../src/state-machine/states');

describe('Transaction model', () => {
  test('normalizes all transaction schema fields from a database row', () => {
    const transaction = Transaction.fromRow({
      id: 'txn-1',
      merchant_id: 'merchant-1',
      merchant_order_id: 'order-1',
      amount_paise: '12345',
      currency: 'INR',
      state: STATES.CREATED,
      payment_method: 'card',
      gateway_reference: 'gw-1',
      created_at: new Date('2026-05-05T00:00:00.000Z'),
      updated_at: new Date('2026-05-05T00:01:00.000Z'),
    });

    expect(transaction).toEqual(expect.objectContaining({
      id: 'txn-1',
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
      amountPaise: '12345',
      currency: 'INR',
      state: STATES.CREATED,
      paymentMethod: 'card',
      gatewayReference: 'gw-1',
    }));
  });

  test('requires merchant identity and amount fields', () => {
    expect(() => new Transaction({
      merchantOrderId: 'order-1',
      amountPaise: '100',
    })).toThrow('Transaction requires merchantId');

    expect(() => new Transaction({
      merchantId: 'merchant-1',
      amountPaise: '100',
    })).toThrow('Transaction requires merchantOrderId');

    expect(() => new Transaction({
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
    })).toThrow('Transaction requires amountPaise');
  });

  test('accepts integer paise values and rejects floating amounts', () => {
    expect(new Transaction({
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
      amountPaise: 100,
    }).amountPaise).toBe('100');

    expect(new Transaction({
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
      amountPaise: 100n,
    }).amountPaise).toBe('100');

    expect(() => new Transaction({
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
      amountPaise: 10.5,
    })).toThrow('Transaction amountPaise must be a safe integer');
  });

  test('serializes back to persistence field names', () => {
    const transaction = new Transaction({
      id: 'txn-1',
      merchantId: 'merchant-1',
      merchantOrderId: 'order-1',
      amountPaise: '500',
      currency: 'INR',
      state: STATES.AUTHORISED,
    });

    expect(transaction.toPersistence()).toEqual(expect.objectContaining({
      id: 'txn-1',
      merchant_id: 'merchant-1',
      merchant_order_id: 'order-1',
      amount_paise: '500',
      currency: 'INR',
      state: STATES.AUTHORISED,
    }));
  });
});
