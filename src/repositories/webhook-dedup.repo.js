const logger = require('../utils/logger');

/**
 * Repository for webhook deduplication (processed_webhook_events table)
 * Implements A5.4 specification for idempotent webhook processing
 */

/**
 * Extract event ID from gateway-specific webhook payload
 * Each gateway uses different field names and structures
 *
 * @param {string} gateway - Gateway name (razorpay, stripe, payu, upi)
 * @param {object} payload - Raw webhook payload
 * @returns {string|null} Event ID or null if not found
 */
function extractEventId(gateway, payload) {
  if (!payload || typeof payload !== 'object') {
    return null;
  }

  switch (gateway.toLowerCase()) {
    case 'razorpay':
      // Razorpay: {"event":"payment.authorized","contains":["payment"],"payload":{...}}
      return payload.event_id || payload.event || null;

    case 'stripe':
      // Stripe: {"id":"evt_1234...","type":"payment_intent.succeeded",...}
      return payload.id || null;

    case 'payu':
      // PayU: {"txnId":"...","transactionId":"...","status":"success",...}
      return payload.txnId || payload.transactionId || null;

    case 'upi':
      // UPI: Various UPI providers use different fields
      // Common: rrn, utr, txnId, transaction_id
      return (
        payload.rrn ||
        payload.utr ||
        payload.txnId ||
        payload.transaction_id ||
        payload.tran_id ||
        null
      );

    default:
      logger.warn({ gateway }, 'Unknown gateway in event ID extraction');
      return null;
  }
}

/**
 * Calculate payload hash for deduplication validation
 * Prevents processing of events with same ID but different payloads
 *
 * @param {object|string} payload - Webhook payload
 * @returns {string} SHA-256 hash
 */
function calculatePayloadHash(payload) {
  const crypto = require('crypto');
  const content =
    typeof payload === 'string' ? payload : JSON.stringify(payload);
  return crypto.createHash('sha256').update(content).digest('hex');
}

/**
 * Check if webhook event has already been processed (atomic read)
 *
 * @param {object} pool - PostgreSQL connection pool
 * @param {string} gateway - Gateway name
 * @param {string} eventId - Event ID
 * @returns {Promise<object|null>} Existing record or null
 */
async function checkEventExists(pool, gateway, eventId) {
  const result = await pool.query(
    `SELECT
      gateway,
      event_id,
      event_type,
      payload_hash,
      transaction_id,
      processed_at
     FROM processed_webhook_events
     WHERE gateway = $1 AND event_id = $2`,
    [gateway, eventId]
  );

  return result.rows[0] || null;
}

/**
 * Atomically insert webhook event record if not already processed
 * Uses INSERT ... ON CONFLICT DO NOTHING for idempotency
 * Must be called within a transaction to ensure atomicity with processing
 *
 * @param {object} client - PostgreSQL transaction client
 * @param {string} gateway - Gateway name
 * @param {string} eventId - Event ID
 * @param {string} eventType - Event type (e.g., "payment.authorized")
 * @param {string} payloadHash - SHA-256 hash of payload
 * @param {string|null} transactionId - Associated transaction ID (optional)
 * @returns {Promise<boolean>} true if inserted, false if already existed
 */
async function insertEventAtomic(
  client,
  gateway,
  eventId,
  eventType,
  payloadHash,
  transactionId
) {
  const result = await client.query(
    `INSERT INTO processed_webhook_events
      (gateway, event_id, event_type, payload_hash, transaction_id, processed_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (gateway, event_id) DO NOTHING
     RETURNING gateway, event_id`,
    [gateway, eventId, eventType, payloadHash, transactionId]
  );

  // If 0 rows returned, event already existed (conflict)
  return result.rowCount > 0;
}

/**
 * Mark webhook as duplicate and fetch original processing result
 * Used to return idempotent response for already-processed events
 *
 * @param {object} pool - PostgreSQL connection pool
 * @param {string} gateway - Gateway name
 * @param {string} eventId - Event ID
 * @returns {Promise<object>} Original event record
 */
async function getDuplicateEventRecord(pool, gateway, eventId) {
  const result = await pool.query(
    `SELECT
      gateway,
      event_id,
      event_type,
      transaction_id,
      processed_at,
      (NOW() - processed_at) AS age_seconds
     FROM processed_webhook_events
     WHERE gateway = $1 AND event_id = $2`,
    [gateway, eventId]
  );

  return result.rows[0] || null;
}

/**
 * Update transaction ID for webhook event (after transaction creation)
 * Called after webhook processing creates/updates transaction
 *
 * @param {object} client - PostgreSQL transaction client
 * @param {string} gateway - Gateway name
 * @param {string} eventId - Event ID
 * @param {string} transactionId - Transaction ID
 * @returns {Promise<object>} Update result
 */
async function updateEventTransactionId(client, gateway, eventId, transactionId) {
  return client.query(
    `UPDATE processed_webhook_events
     SET transaction_id = $1
     WHERE gateway = $2 AND event_id = $3`,
    [transactionId, gateway, eventId]
  );
}

/**
 * Get webhook event statistics for monitoring
 *
 * @param {object} pool - PostgreSQL connection pool
 * @returns {Promise<object>} Statistics
 */
async function getWebhookStats(pool) {
  const result = await pool.query(
    `SELECT
      gateway,
      COUNT(*) as total_events,
      COUNT(DISTINCT transaction_id) as unique_transactions,
      COUNT(CASE WHEN processed_at > NOW() - INTERVAL '1 hour' THEN 1 END) as events_last_hour,
      COUNT(CASE WHEN processed_at > NOW() - INTERVAL '24 hours' THEN 1 END) as events_last_24h,
      MIN(processed_at) as oldest_event,
      MAX(processed_at) as newest_event
     FROM processed_webhook_events
     GROUP BY gateway
     ORDER BY gateway`
  );

  return result.rows;
}

/**
 * Clean up old webhook events (older than retention period)
 * Call periodically to manage table size
 *
 * @param {object} pool - PostgreSQL connection pool
 * @param {number} retentionDays - Number of days to keep (default: 90)
 * @returns {Promise<number>} Number of deleted rows
 */
async function cleanupOldEvents(pool, retentionDays = 90) {
  const result = await pool.query(
    `DELETE FROM processed_webhook_events
     WHERE processed_at < NOW() - INTERVAL '1 day' * $1`,
    [retentionDays]
  );

  logger.info(
    { deletedRows: result.rowCount, retentionDays },
    'Cleaned up old webhook events'
  );

  return result.rowCount;
}

module.exports = {
  extractEventId,
  calculatePayloadHash,
  checkEventExists,
  insertEventAtomic,
  getDuplicateEventRecord,
  updateEventTransactionId,
  getWebhookStats,
  cleanupOldEvents,
};
