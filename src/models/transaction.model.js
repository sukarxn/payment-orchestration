const { STATES } = require('../state-machine/states');

const REQUIRED_FIELDS = [
  'merchantId',
  'merchantOrderId',
  'amountPaise',
  'currency',
  'state',
];

function requireValue(value, fieldName) {
  if (value === undefined || value === null || value === '') {
    throw new TypeError(`Transaction requires ${fieldName}`);
  }
}

function normalizeAmountPaise(value) {
  requireValue(value, 'amountPaise');

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError('Transaction amountPaise must be a safe integer');
    }

    return String(value);
  }

  if (typeof value === 'string' && /^\d+$/.test(value)) {
    return value;
  }

  throw new TypeError('Transaction amountPaise must be an integer value');
}

class Transaction {
  constructor({
    id = null,
    merchantId,
    merchantOrderId,
    amountPaise,
    currency = 'INR',
    state = STATES.CREATED,
    paymentMethod = null,
    gatewayReference = null,
    createdAt = null,
    updatedAt = null,
  }) {
    requireValue(merchantId, 'merchantId');
    requireValue(merchantOrderId, 'merchantOrderId');
    requireValue(currency, 'currency');
    requireValue(state, 'state');

    this.id = id;
    this.merchantId = merchantId;
    this.merchantOrderId = merchantOrderId;
    this.amountPaise = normalizeAmountPaise(amountPaise);
    this.currency = currency;
    this.state = state;
    this.paymentMethod = paymentMethod;
    this.gatewayReference = gatewayReference;
    this.createdAt = createdAt;
    this.updatedAt = updatedAt;

    Object.freeze(this);
  }

  static fromRow(row) {
    return new Transaction({
      id: row.id,
      merchantId: row.merchant_id,
      merchantOrderId: row.merchant_order_id,
      amountPaise: row.amount_paise,
      currency: row.currency,
      state: row.state,
      paymentMethod: row.payment_method,
      gatewayReference: row.gateway_reference,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
  }

  toPersistence() {
    return {
      id: this.id,
      merchant_id: this.merchantId,
      merchant_order_id: this.merchantOrderId,
      amount_paise: this.amountPaise,
      currency: this.currency,
      state: this.state,
      payment_method: this.paymentMethod,
      gateway_reference: this.gatewayReference,
      created_at: this.createdAt,
      updated_at: this.updatedAt,
    };
  }
}

Transaction.REQUIRED_FIELDS = Object.freeze(REQUIRED_FIELDS);

module.exports = Transaction;
