const webhookDedupRepo = require('../repositories/webhook-dedup.repo');
const AppError = require('../errors/AppError');
const logger = require('../utils/logger');

/**
 * WebhookDeduplicationService - A5.4 Implementation
 *
 * Ensures idempotent webhook processing by:
 * 1. Extracting event ID from gateway-specific payload
 * 2. Atomically checking if event already processed
 * 3. If new: inserting record and allowing processing
 * 4. If duplicate: returning 200 immediately (idempotent)
 * 5. Preventing race conditions via database transaction
 *
 * Usage:
 *   const result = await dedupService.processWebhookEvent({
 *     pool,
 *     gateway: 'razorpay',
 *     payload: { event_id: '123', ... },
 *     processor: async (eventRecord) => {
 *       // Process event (inside transaction)
 *       return { status: 'processed' };
 *     }
 *   });
 *
 *   if (result.isDuplicate) {
 *     // Already processed, return 200 immediately
 *     return res.json({ status: 'acknowledged' });
 *   }
 *
 *   // New event processed
 *   res.json({ status: 'received', transaction_id: result.transactionId });
 */

class WebhookDeduplicationService {
  constructor(pool) {
    this.pool = pool;
  }

  /**
   * Main deduplication flow - process webhook with idempotency
   *
   * @param {object} options
   * @param {string} options.gateway - Gateway name (razorpay, stripe, payu, upi)
   * @param {object} options.payload - Raw webhook payload
   * @param {string} options.eventType - Event type (e.g., "payment.authorized")
   * @param {Function} options.processor - Async function to process event
   *   - Called only for new events (not duplicates)
   *   - Receives (client, eventRecord) within transaction
   *   - Can perform DB operations using provided client
   *   - Signature: async (client, eventRecord) => ({ transactionId, ... })
   *
   * @returns {Promise<object>} Result object with:
   *   - isDuplicate: boolean
   *   - eventId: string
   *   - transactionId: uuid (if available)
   *   - ageSeconds: number (if duplicate - how long ago processed)
   *   - processingResult: object (result from processor, if new)
   *
   * @throws {AppError} 400 if event ID not found in payload
   * @throws {AppError} 500 if database error
   */
  async processWebhookEvent(options) {
    const { gateway, payload, eventType, processor } = options;

    if (!gateway || !payload || !processor) {
      throw new AppError(
        'Missing required parameters: gateway, payload, processor',
        400,
        'WEBHOOK_INVALID_REQUEST'
      );
    }

    // Step 1: Extract event ID from gateway-specific payload
    const eventId = webhookDedupRepo.extractEventId(gateway, payload);

    if (!eventId) {
      logger.warn({ gateway, payloadKeys: Object.keys(payload) },
        'Could not extract event ID from webhook payload'
      );
      throw new AppError(
        'Event ID not found in webhook payload',
        400,
        'WEBHOOK_INVALID_EVENT_ID'
      );
    }

    logger.debug(
      { gateway, eventId, eventType },
      'Processing webhook event'
    );

    // Step 2: Quick check - is this event already processed?
    // This is an optimization to avoid transaction overhead for obvious duplicates
    const existingEvent = await webhookDedupRepo.checkEventExists(
      this.pool,
      gateway,
      eventId
    );

    if (existingEvent) {
      logger.info(
        { gateway, eventId, eventType, existingEvent },
        'Webhook event already processed (duplicate)'
      );

      const ageSeconds = Math.floor(
        (Date.now() - new Date(existingEvent.processed_at).getTime()) / 1000
      );

      return {
        isDuplicate: true,
        eventId,
        gateway,
        eventType,
        transactionId: existingEvent.transaction_id,
        originalProcessedAt: existingEvent.processed_at,
        ageSeconds,
      };
    }

    // Step 3: New event - begin transaction for atomic insert + processing
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Calculate payload hash for integrity checking
      const payloadHash = webhookDedupRepo.calculatePayloadHash(payload);

      // Attempt to insert event record (will fail if concurrent insert succeeded)
      const wasInserted = await webhookDedupRepo.insertEventAtomic(
        client,
        gateway,
        eventId,
        eventType,
        payloadHash,
        null // transaction_id will be set after processing if needed
      );

      if (!wasInserted) {
        // Another concurrent webhook won the race - treat as duplicate
        logger.info(
          { gateway, eventId, eventType },
          'Concurrent webhook insert detected (race condition handled)'
        );

        // Rollback our transaction and fetch the winning record
        await client.query('ROLLBACK');
        client.release();

        const winnerRecord = await webhookDedupRepo.getDuplicateEventRecord(
          this.pool,
          gateway,
          eventId
        );

        return {
          isDuplicate: true,
          eventId,
          gateway,
          eventType,
          transactionId: winnerRecord?.transaction_id,
          concurrentWinner: true,
          ageSeconds: winnerRecord?.age_seconds,
        };
      }

      // Step 4: Event inserted successfully - now process it
      const eventRecord = {
        gateway,
        eventId,
        eventType,
        payloadHash,
        payload,
      };

      let processingResult = null;

      try {
        // Call processor function with transaction client
        // Processor can perform DB operations within same transaction
        processingResult = await processor(client, eventRecord);
      } catch (error) {
        // Processor threw error - rollback everything
        logger.error(
          { gateway, eventId, error: error.message },
          'Webhook processor error'
        );

        await client.query('ROLLBACK');
        client.release();

        throw error;
      }

      // Step 5: If processor returned transactionId, update the event record
      if (processingResult?.transactionId) {
        await webhookDedupRepo.updateEventTransactionId(
          client,
          gateway,
          eventId,
          processingResult.transactionId
        );
      }

      // Commit transaction - both event record and processing are now atomic
      await client.query('COMMIT');

      logger.info(
        { gateway, eventId, eventType, transactionId: processingResult?.transactionId },
        'Webhook event processed successfully'
      );

      return {
        isDuplicate: false,
        eventId,
        gateway,
        eventType,
        transactionId: processingResult?.transactionId,
        processingResult,
      };
    } catch (error) {
      // Ensure rollback on any error
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        logger.error(
          { error: rollbackError.message },
          'Rollback failed'
        );
      }

      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Get webhook processing statistics
   * Useful for monitoring and debugging
   *
   * @returns {Promise<Array>} Statistics per gateway
   */
  async getStatistics() {
    return webhookDedupRepo.getWebhookStats(this.pool);
  }

  /**
   * Clean up old webhook events
   * Should be called periodically (e.g., hourly background job)
   *
   * @param {number} retentionDays - Keep events from last N days (default: 90)
   * @returns {Promise<object>} Cleanup result { deletedRows, retentionDays }
   */
  async cleanupOldEvents(retentionDays = 90) {
    const deletedRows = await webhookDedupRepo.cleanupOldEvents(
      this.pool,
      retentionDays
    );

    return { deletedRows, retentionDays };
  }
}

module.exports = WebhookDeduplicationService;
