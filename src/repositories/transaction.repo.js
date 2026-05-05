const Transaction = require('../models/transaction.model');

function mapResult(result) {
  return {
    ...result,
    rows: result.rows.map(row => Transaction.fromRow(row)),
  };
}

async function findByIdForUpdate(client, transactionId) {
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

  return mapResult(result);
}

async function updateState(client, transactionId, state) {
  return client.query(
    'UPDATE transactions SET state = $1, updated_at = NOW() WHERE id = $2',
    [state, transactionId]
  );
}

module.exports = {
  findByIdForUpdate,
  updateState,
};
