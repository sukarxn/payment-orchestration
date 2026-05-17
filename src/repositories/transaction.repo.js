const Transaction = require('../models/transaction.model');

class TransactionRepository {
  constructor(pool) {
    if (!pool) {
      throw new Error('Database pool is required for TransactionRepository');
    }
    this.pool = pool;
  }

  mapResult(result) {
    return {
      ...result,
      rows: result.rows.map(row => Transaction.fromRow(row)),
    };
  }

  async findByIdForUpdate(client, transactionId) {
    const result = await client.query(
      `SELECT
        id,
        merchant_id,
        merchant_order_id,
        amount_paise,
        currency,
        state,
        payment_method,
        gateway_reference,
        created_at,
        updated_at
       FROM transactions
       WHERE id = $1
       FOR UPDATE`,
      [transactionId]
    );

    return this.mapResult(result);
  }

  async updateState(client, transactionId, state) {
    return client.query(
      'UPDATE transactions SET state = $1, updated_at = NOW() WHERE id = $2',
      [state, transactionId]
    );
  }
}

module.exports = TransactionRepository;
