/**
 * Webhook Routes - Integration of Signature Verification + Deduplication + Event Processing
 *
 * Flow:
 * 1. POST /webhooks/:gateway (with X-Signature header)
 * 2. Middleware: Verify signature (reject if invalid)
 * 3. Service: Check if event already processed (deduplication)
 *   - If duplicate: Return 200 immediately
 *   - If new: Acquire lock and proceed
 * 4. Service: Process webhook event
 *   - Extract transaction info
 *   - Validate amount
 *   - Update transaction state via state machine
 *   - Create state log
 * 5. Response: Return 200 with transaction ID
 */

const express = require('express');
const logger = require('../utils/logger');
const AppError = require('../errors/AppError');
const WebhookDeduplicationService = require('../services/webhook-dedup.service');
const WebhookQueueService = require('../services/webhook-queue.service');
const webhookEventProcessor = require('../services/webhook-event-processor');

function createWebhooksRouter(pool) {
  const router = express.Router();
  const dedupService = new WebhookDeduplicationService(pool);
  const queueService = new WebhookQueueService(pool);

  /**
   * Webhook processor function for deduplication service
   * Called only for new webhook events (not duplicates)
   * Runs within transaction for atomicity
   * 
   * Handles out-of-order webhook case:
   * If transaction not found, queues webhook for later replay
   */
  const createWebhookProcessor = (gateway) => {
    return async (client, eventRecord) => {
      const { payload, eventId, eventType } = eventRecord;

      logger.debug(
        { gateway, eventId, eventType },
        'Processing webhook event'
      );

      try {
        // Try to process webhook event: validate amount, update state machine
        const result = await webhookEventProcessor.processWebhookEvent(client, {
          gateway,
          eventType: eventType || payload.event || payload.type,
          payload,
          eventId,
        });

        logger.info(
          {
            gateway,
            eventId,
            transactionId: result.transactionId,
            fromState: result.fromState,
            toState: result.toState,
            applied: result.applied,
          },
          'Webhook event processed'
        );

        return {
          transactionId: result.transactionId,
          stateTransition: result.applied
            ? `${result.fromState} → ${result.toState}`
            : 'IDEMPOTENT',
        };
      } catch (error) {
        // Handle out-of-order webhook case: transaction doesn't exist yet
        if (error.code === 'WEBHOOK_TRANSACTION_NOT_FOUND') {
          logger.info(
            { gateway, eventId, errorCode: error.code },
            'Webhook arrived before transaction - queueing for replay'
          );

          // Queue webhook for later replay when transaction is created
          const queuedRecord = await queueService.queueWebhook({
            gateway,
            eventId: eventId || `${gateway}_${Date.now()}`,
            eventType: eventType || payload.event || payload.type,
            payload,
          });

          return {
            queued: true,
            queuedId: queuedRecord.id,
            reason: 'Transaction not yet created - webhook will be replayed on transaction creation',
          };
        }

        // Re-throw other errors
        throw error;
      }
    };
  };

  /**
   * Generic webhook handler factory
   */
  const createWebhookHandler = (gateway) => {
    return async (req, res, next) => {
      try {
        const payload = req.body;

        logger.debug(
          {
            gateway,
            payloadKeys: Object.keys(payload).slice(0, 5),
          },
          'Webhook received'
        );

        // Use deduplication service to handle atomicity + dedup
        const result = await dedupService.processWebhookEvent({
          gateway,
          payload,
          eventType: payload.event || payload.type || 'unknown',

          // Processor called only for new events
          processor: createWebhookProcessor(gateway),
        });

        // Return 200 for both new and duplicate events (idempotent)
        res.status(200).json({
          status: result.isDuplicate ? 'acknowledged' : 'received',
          isDuplicate: result.isDuplicate,
          eventId: result.eventId,
          transactionId: result.transactionId,
          ageSeconds: result.ageSeconds || null,
          processingDetails: result.processingResult || null,
        });
      } catch (error) {
        next(error);
      }
    };
  };

  /**
   * Razorpay Webhooks
   * https://razorpay.com/docs/webhooks/
   */
  router.post(
    '/razorpay',
    require('../middleware/webhook-signature')('razorpay'),
    createWebhookHandler('razorpay')
  );

  /**
   * Stripe Webhooks
   * https://stripe.com/docs/webhooks
   */
  router.post(
    '/stripe',
    require('../middleware/webhook-signature')('stripe'),
    createWebhookHandler('stripe')
  );

  /**
   * PayU Webhooks
   * https://www.payumoney.com/dev-guide/webhook-documentation
   */
  router.post(
    '/payu',
    require('../middleware/webhook-signature')('payu'),
    createWebhookHandler('payu')
  );

  /**
   * UPI Webhooks
   * Different UPI providers have different structures
   */
  router.post(
    '/upi',
    require('../middleware/webhook-signature')('upi'),
    createWebhookHandler('upi')
  );

  /**
   * Health check endpoint for webhook setup
   * Test if webhook endpoint is reachable
   */
  router.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      webhooks: ['razorpay', 'stripe', 'payu', 'upi'],
      timestamp: new Date().toISOString(),
    });
  });

  /**
   * Statistics endpoint for monitoring
   * Admin-only: Monitor webhook processing statistics
   */
  router.get('/stats', async (req, res, next) => {
    try {
      const stats = await dedupService.getStatistics();
      res.json({
        stats,
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      next(error);
    }
  });

  /**
   * Error handling middleware for webhook routes
   * Catches errors from webhook handlers
   */
  router.use((error, req, res, next) => {
    logger.error(
      {
        error: error.message,
        code: error.code,
        statusCode: error.statusCode,
        path: req.path,
      },
      'Webhook error'
    );

    if (error instanceof AppError) {
      return res.status(error.statusCode).json({
        error: error.code,
        message: error.message,
        timestamp: new Date().toISOString(),
      });
    }

    // Generic error response
    res.status(500).json({
      error: 'WEBHOOK_ERROR',
      message: 'Internal server error processing webhook',
      timestamp: new Date().toISOString(),
    });
  });

  return router;
}

module.exports = createWebhooksRouter;
