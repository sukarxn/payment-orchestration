/**
 * Webhook Queue Service
 * 
 * Handles out-of-order webhooks that arrive before transaction is created.
 * Pattern: Webhook arrives → Transaction lookup fails → Queue webhook
 *          Later: Transaction created → Replay queued webhooks
 * 
 * Use case: Race condition where webhook delivery is faster than API response
 * to client. Webhook arrives before transaction is committed to database.
 */

const logger = require('../utils/logger');
const AppError = require('../errors/AppError');

class WebhookQueueService {
  constructor(pool) {
    this.pool = pool;
  }

  /**
   * Queue a webhook that arrived before transaction exists
   * Stores webhook with QUEUED status for later replay
   * 
   * @param {Object} options
   * @param {string} options.gateway - Payment gateway (razorpay, stripe, payu, upi)
   * @param {string} options.eventId - Webhook event ID (from gateway)
   * @param {string} options.eventType - Event type (payment.authorized, etc)
   * @param {Object} options.payload - Full webhook payload
   * @returns {Promise<Object>} Queued record
   */
  async queueWebhook({ gateway, eventId, eventType, payload }) {
    const client = await this.pool.connect();
    try {
      const query = `
        INSERT INTO webhook_queue (gateway, event_id, event_type, payload, status)
        VALUES ($1, $2, $3, $4, 'QUEUED')
        ON CONFLICT (gateway, event_id) DO UPDATE
        SET updated_at = CURRENT_TIMESTAMP,
            status = CASE 
              WHEN webhook_queue.status IN ('PROCESSED', 'EXPIRED') THEN 'QUEUED'
              ELSE webhook_queue.status
            END
        RETURNING id, gateway, event_id, status, created_at;
      `;

      const result = await client.query(query, [
        gateway,
        eventId,
        eventType,
        JSON.stringify(payload)
      ]);

      logger.info(
        {
          webhook_queue_id: result.rows[0].id,
          gateway,
          event_id: eventId,
          status: result.rows[0].status
        },
        'Webhook queued due to transaction not found'
      );

      return result.rows[0];
    } finally {
      client.release();
    }
  }

  /**
   * Get all queued webhooks for a specific gateway reference
   * Used when transaction is created to find any pending webhooks
   * 
   * @param {Object} options
   * @param {string} options.gateway - Payment gateway
   * @param {string} options.gatewayReference - Payment ID from gateway
   * @returns {Promise<Array>} Queued webhooks
   */
  async getQueuedWebhooksForReference({ gateway, gatewayReference }) {
    const client = await this.pool.connect();
    try {
      const query = `
        SELECT id, gateway, event_id, event_type, payload, attempt_count, expires_at
        FROM webhook_queue
        WHERE gateway = $1 
          AND gateway_reference = $2
          AND status = 'QUEUED'
          AND expires_at > CURRENT_TIMESTAMP
        ORDER BY created_at ASC;
      `;

      const result = await client.query(query, [gateway, gatewayReference]);

      return result.rows.map(row => ({
        ...row,
        payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload
      }));
    } finally {
      client.release();
    }
  }

  /**
   * Mark a queued webhook as being processed
   * Increments attempt count and sets status to PROCESSING
   * 
   * @param {string} queueId - Webhook queue record ID
   * @returns {Promise<Object>} Updated record
   */
  async markProcessing(queueId) {
    const client = await this.pool.connect();
    try {
      const query = `
        UPDATE webhook_queue
        SET status = 'PROCESSING',
            attempt_count = attempt_count + 1,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id, attempt_count, max_attempts;
      `;

      const result = await client.query(query, [queueId]);

      if (result.rows.length === 0) {
        throw new AppError('WEBHOOK_QUEUE_NOT_FOUND', 'Webhook queue record not found', 404);
      }

      return result.rows[0];
    } finally {
      client.release();
    }
  }

  /**
   * Mark a queued webhook as successfully processed
   * Sets status to PROCESSED and stores transaction ID
   * 
   * @param {string} queueId - Webhook queue record ID
   * @param {string} transactionId - Transaction ID that was created/updated
   * @returns {Promise<Object>} Updated record
   */
  async markProcessed(queueId, transactionId) {
    const client = await this.pool.connect();
    try {
      const query = `
        UPDATE webhook_queue
        SET status = 'PROCESSED',
            processed_transaction_id = $2,
            processed_at = CURRENT_TIMESTAMP,
            last_error_code = NULL,
            last_error_message = NULL,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id, status, processed_at;
      `;

      const result = await client.query(query, [queueId, transactionId]);

      logger.info(
        {
          webhook_queue_id: queueId,
          transaction_id: transactionId,
          status: result.rows[0].status
        },
        'Queued webhook processed successfully'
      );

      return result.rows[0];
    } finally {
      client.release();
    }
  }

  /**
   * Mark a queued webhook as failed
   * Stores error and checks if max attempts exceeded
   * 
   * @param {string} queueId - Webhook queue record ID
   * @param {Object} error - Error object with code and message
   * @returns {Promise<Object>} Updated record with status (PROCESSING or FAILED)
   */
  async markFailed(queueId, error) {
    const client = await this.pool.connect();
    try {
      // First check attempt count
      const checkQuery = `
        SELECT attempt_count, max_attempts FROM webhook_queue WHERE id = $1;
      `;
      const checkResult = await client.query(checkQuery, [queueId]);

      if (checkResult.rows.length === 0) {
        throw new AppError('WEBHOOK_QUEUE_NOT_FOUND', 'Webhook queue record not found', 404);
      }

      const { attempt_count, max_attempts } = checkResult.rows[0];
      const nextStatus = attempt_count >= max_attempts ? 'FAILED' : 'QUEUED';

      // Update with new status
      const updateQuery = `
        UPDATE webhook_queue
        SET status = $2,
            last_error_code = $3,
            last_error_message = $4,
            updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
        RETURNING id, status, attempt_count, max_attempts;
      `;

      const result = await client.query(updateQuery, [
        queueId,
        nextStatus,
        error.code || 'UNKNOWN_ERROR',
        error.message || 'Unknown error'
      ]);

      logger.warn(
        {
          webhook_queue_id: queueId,
          error_code: error.code,
          attempt_count: attempt_count + 1,
          max_attempts,
          status: nextStatus
        },
        'Queued webhook processing failed'
      );

      return result.rows[0];
    } finally {
      client.release();
    }
  }

  /**
   * Replay a queued webhook through the event processor
   * Handles processing, success/failure marking, and cleanup
   * 
   * @param {string} queueId - Webhook queue record ID
   * @param {Function} eventProcessor - async (client, options) => result
   * @returns {Promise<Object>} Processing result
   */
  async replayWebhook(queueId, eventProcessor) {
    let queueRecord;

    try {
      // Mark as processing
      queueRecord = await this.markProcessing(queueId);

      // Get full record
      const client = await this.pool.connect();
      try {
        const query = `
          SELECT id, gateway, event_id, event_type, payload, processed_transaction_id
          FROM webhook_queue
          WHERE id = $1;
        `;
        const result = await client.query(query, [queueId]);
        queueRecord = {
          ...result.rows[0],
          payload: typeof result.rows[0].payload === 'string' 
            ? JSON.parse(result.rows[0].payload) 
            : result.rows[0].payload
        };
      } finally {
        client.release();
      }

      // Process the webhook
      const processingClient = await this.pool.connect();
      try {
        const result = await eventProcessor(processingClient, {
          gateway: queueRecord.gateway,
          eventType: queueRecord.event_type,
          payload: queueRecord.payload,
          eventId: queueRecord.event_id
        });

        // Mark as processed
        const transactionId = result.transactionId || queueRecord.processed_transaction_id;
        await this.markProcessed(queueId, transactionId);

        return { success: true, result };
      } finally {
        processingClient.release();
      }
    } catch (error) {
      // Mark as failed
      if (queueRecord) {
        await this.markFailed(queueId, error);
      }

      throw error;
    }
  }

  /**
   * Replay all queued webhooks for a transaction
   * Called after transaction is created to process any pending webhooks
   * 
   * @param {Object} options
   * @param {string} options.gateway - Payment gateway
   * @param {string} options.gatewayReference - Payment reference from gateway
   * @param {Function} options.eventProcessor - async (client, options) => result
   * @returns {Promise<Object>} Replay results
   */
  async replayWebhooksForTransaction({ gateway, gatewayReference, eventProcessor }) {
    const queuedWebhooks = await this.getQueuedWebhooksForReference({
      gateway,
      gatewayReference
    });

    if (queuedWebhooks.length === 0) {
      return { replayed: 0, succeeded: 0, failed: 0, webhooks: [] };
    }

    const results = {
      replayed: queuedWebhooks.length,
      succeeded: 0,
      failed: 0,
      webhooks: []
    };

    for (const webhook of queuedWebhooks) {
      try {
        await this.replayWebhook(webhook.id, eventProcessor);
        results.succeeded++;
        results.webhooks.push({
          id: webhook.id,
          status: 'replayed',
          event_type: webhook.event_type
        });
      } catch (error) {
        results.failed++;
        results.webhooks.push({
          id: webhook.id,
          status: 'failed',
          event_type: webhook.event_type,
          error: error.code
        });

        logger.error(
          {
            webhook_id: webhook.id,
            error_code: error.code,
            gateway,
            gateway_reference: gatewayReference
          },
          'Failed to replay queued webhook'
        );
      }
    }

    logger.info(
      {
        gateway,
        gateway_reference: gatewayReference,
        ...results
      },
      'Completed webhook replay for transaction'
    );

    return results;
  }

  /**
   * Get webhook queue statistics
   * Returns counts by status for monitoring
   * 
   * @returns {Promise<Object>} Statistics
   */
  async getStats() {
    const client = await this.pool.connect();
    try {
      const query = `
        SELECT 
          status,
          COUNT(*) as count,
          COUNT(CASE WHEN attempt_count > 1 THEN 1 END) as retried,
          ROUND(AVG(EXTRACT(EPOCH FROM (updated_at - created_at)))::numeric, 2) as avg_duration_seconds
        FROM webhook_queue
        WHERE created_at > CURRENT_TIMESTAMP - INTERVAL '1 hour'
        GROUP BY status
        ORDER BY status;
      `;

      const result = await client.query(query);

      const stats = {
        total: 0,
        by_status: {},
        retried: 0
      };

      result.rows.forEach(row => {
        stats.total += row.count;
        stats.by_status[row.status.toLowerCase()] = {
          count: row.count,
          retried: row.retried,
          avg_duration_seconds: parseFloat(row.avg_duration_seconds) || 0
        };
      });

      return stats;
    } finally {
      client.release();
    }
  }

  /**
   * Clean up expired webhook queue records
   * Runs periodically to remove webhooks older than expiry
   * 
   * @returns {Promise<Object>} Cleanup results
   */
  async cleanupExpiredWebhooks() {
    const client = await this.pool.connect();
    try {
      const query = `
        DELETE FROM webhook_queue
        WHERE expires_at < CURRENT_TIMESTAMP
        RETURNING id, gateway, event_id, status;
      `;

      const result = await client.query(query);

      const summary = {
        deleted: result.rows.length,
        by_status: {}
      };

      result.rows.forEach(row => {
        summary.by_status[row.status] = (summary.by_status[row.status] || 0) + 1;
      });

      if (result.rows.length > 0) {
        logger.info(summary, 'Cleaned up expired webhook queue records');
      }

      return summary;
    } finally {
      client.release();
    }
  }
}

module.exports = WebhookQueueService;
