const TransactionStateLog = require('../models/transaction-state-log.model');

function mapResult(result) {
  return {
    ...result,
    rows: result.rows.map(row => TransactionStateLog.fromRow(row)),
  };
}

async function findAppliedTransition(client, {
  transactionId,
  fromState,
  event,
}) {
  const result = await client.query(
    `SELECT
       id,
       transaction_id,
       from_state,
       to_state,
       event,
       gateway_reference,
       gateway_response,
       metadata,
       created_by,
       status,
       actor,
       error_code,
       error_message,
       idempotency_key,
       created_at
     FROM transaction_state_log
     WHERE transaction_id = $1
       AND from_state = $2
       AND event = $3
       AND status = 'APPLIED'
     ORDER BY created_at ASC
     LIMIT 1`,
    [transactionId, fromState, event]
  );

  return mapResult(result);
}

async function insert(client, input) {
  const log = TransactionStateLog.fromTransition(input);
  const row = log.toPersistence();

  return client.query(
    `INSERT INTO transaction_state_log (
      transaction_id,
      from_state,
      to_state,
      event,
      gateway_reference,
      gateway_response,
      metadata,
      created_by,
      status,
      actor,
      error_code,
      error_message,
      idempotency_key
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
    [
      row.transaction_id,
      row.from_state,
      row.to_state,
      row.event,
      row.gateway_reference,
      row.gateway_response,
      row.metadata,
      row.created_by,
      row.status,
      row.actor,
      row.error_code,
      row.error_message,
      row.idempotency_key,
    ]
  );
}

module.exports = {
  findAppliedTransition,
  insert,
};
