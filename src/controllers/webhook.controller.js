const { AppError } = require('../errors');
const logger = require('../utils/logger');

/**
 * Webhook Controller
 * Handles webhook events from different payment gateways
 */
class WebhookController {
  constructor(pool, webhookProcessor) {
    this.pool = pool;
    this.webhookProcessor = webhookProcessor;
  }

  /**
   * POST /api/v1/webhooks/razorpay
   * Razorpay webhook receiver
   */
  async razorpayWebhook(req, res, next) {
    try {
      const requestId = req.id;
      const event = req.body;

      logger.info(
        { event: event.event, requestId },
        'Received Razorpay webhook'
      );

      // Process webhook asynchronously
      this.webhookProcessor.processRazorpayEvent(event, requestId).catch((error) => {
        logger.error(
          { error: error.message, requestId },
          'Error processing Razorpay webhook'
        );
      });

      // Return success immediately (webhooks are processed asynchronously)
      res.json({
        success: true,
        data: { webhookId: event.id || 'unknown' },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Razorpay webhook error'
      );
      next(error);
    }
  }

  /**
   * POST /api/v1/webhooks/stripe
   * Stripe webhook receiver
   */
  async stripeWebhook(req, res, next) {
    try {
      const requestId = req.id;
      const event = req.body;

      logger.info(
        { event: event.type, requestId },
        'Received Stripe webhook'
      );

      // Process webhook asynchronously
      this.webhookProcessor.processStripeEvent(event, requestId).catch((error) => {
        logger.error(
          { error: error.message, requestId },
          'Error processing Stripe webhook'
        );
      });

      res.json({
        success: true,
        data: { webhookId: event.id || 'unknown' },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Stripe webhook error'
      );
      next(error);
    }
  }

  /**
   * POST /api/v1/webhooks/payu
   * PayU webhook receiver
   */
  async payuWebhook(req, res, next) {
    try {
      const requestId = req.id;
      const event = req.body;

      logger.info(
        { event: event.event_type, requestId },
        'Received PayU webhook'
      );

      // Process webhook asynchronously
      this.webhookProcessor.processPayuEvent(event, requestId).catch((error) => {
        logger.error(
          { error: error.message, requestId },
          'Error processing PayU webhook'
        );
      });

      res.json({
        success: true,
        data: { webhookId: event.id || 'unknown' },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'PayU webhook error'
      );
      next(error);
    }
  }

  /**
   * POST /api/v1/webhooks/upi
   * UPI callback receiver
   */
  async upiWebhook(req, res, next) {
    try {
      const requestId = req.id;
      const event = req.body;

      logger.info(
        { event: event.event_type, requestId },
        'Received UPI callback'
      );

      // Process webhook asynchronously
      this.webhookProcessor.processUPIEvent(event, requestId).catch((error) => {
        logger.error(
          { error: error.message, requestId },
          'Error processing UPI callback'
        );
      });

      res.json({
        success: true,
        data: { webhookId: event.id || 'unknown' },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'UPI webhook error'
      );
      next(error);
    }
  }
}

module.exports = WebhookController;
