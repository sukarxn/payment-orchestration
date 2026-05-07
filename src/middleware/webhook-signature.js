const logger = require('../utils/logger');
const { AppError } = require('../errors');
const WebhookSignatureVerifier = require('../services/webhook-signature-verifier.service');

/**
 * Webhook Signature Verification Middleware
 *
 * Verifies webhook signatures from payment gateways (Razorpay, Stripe, PayU, UPI)
 * Rejects webhooks with invalid signatures with 401 Unauthorized
 *
 * Usage:
 *   app.post('/webhooks/razorpay', webhookSignatureMiddleware('razorpay'), handler);
 *   app.post('/webhooks/stripe', webhookSignatureMiddleware('stripe'), handler);
 *
 * Configuration:
 *   - RAZORPAY_WEBHOOK_SECRET
 *   - STRIPE_WEBHOOK_SECRET
 *   - PAYU_MERCHANT_KEY
 *   - PAYU_MERCHANT_SALT
 *   - UPI_WEBHOOK_SECRET
 *
 * @param {string} gateway Gateway name (razorpay, stripe, payu, upi)
 * @returns {function} Express middleware
 */
function createWebhookSignatureMiddleware(gateway) {
  if (!gateway || typeof gateway !== 'string') {
    throw new Error('Gateway name is required');
  }

  const verifier = new WebhookSignatureVerifier();
  const normalizedGateway = gateway.toLowerCase();

  // Signature header keys and secret keys by gateway
  const config = {
    razorpay: {
      signatureHeader: 'x-razorpay-signature',
      secretEnv: 'RAZORPAY_WEBHOOK_SECRET',
    },
    stripe: {
      signatureHeader: 'stripe-signature',
      secretEnv: 'STRIPE_WEBHOOK_SECRET',
    },
    payu: {
      merchantKeyEnv: 'PAYU_MERCHANT_KEY',
      merchantSaltEnv: 'PAYU_MERCHANT_SALT',
    },
    upi: {
      signatureHeader: 'x-signature',
      secretEnv: 'UPI_WEBHOOK_SECRET',
      alternateHeaders: ['x-verify', 'x-upi-signature'],
    },
  };

  const gatewayConfig = config[normalizedGateway];

  if (!gatewayConfig) {
    throw new Error(`Unsupported gateway: ${gateway}`);
  }

  return async (req, res, next) => {
    try {
      const rawBody = req.rawBody || req.body;

      if (!rawBody) {
        logger.warn(
          { gateway: normalizedGateway },
          'Webhook received without body'
        );
        return next(
          new AppError(
            'INVALID_WEBHOOK',
            'Webhook body is required',
            400,
            { gateway: normalizedGateway }
          )
        );
      }

      let isValid = false;

      switch (normalizedGateway) {
        case 'razorpay': {
          const signature = req.headers[gatewayConfig.signatureHeader];
          const secret = process.env[gatewayConfig.secretEnv];

          if (!secret) {
            logger.error(
              { gateway: normalizedGateway },
              `${gatewayConfig.secretEnv} not configured`
            );
            return next(
              new AppError(
                'WEBHOOK_CONFIG_ERROR',
                'Webhook secret not configured',
                500,
                { gateway: normalizedGateway }
              )
            );
          }

          isValid = verifier.verifyRazorpaySignature(rawBody, signature, secret);
          break;
        }

        case 'stripe': {
          const signature = req.headers[gatewayConfig.signatureHeader];
          const secret = process.env[gatewayConfig.secretEnv];

          if (!secret) {
            logger.error(
              { gateway: normalizedGateway },
              `${gatewayConfig.secretEnv} not configured`
            );
            return next(
              new AppError(
                'WEBHOOK_CONFIG_ERROR',
                'Webhook secret not configured',
                500,
                { gateway: normalizedGateway }
              )
            );
          }

          isValid = verifier.verifyStripeSignature(
            rawBody,
            signature,
            secret,
            300 // 5 minute tolerance
          );
          break;
        }

        case 'payu': {
          const merchantKey = process.env[gatewayConfig.merchantKeyEnv];
          const merchantSalt = process.env[gatewayConfig.merchantSaltEnv];

          if (!merchantKey || !merchantSalt) {
            logger.error(
              { gateway: normalizedGateway },
              'PayU credentials not configured'
            );
            return next(
              new AppError(
                'WEBHOOK_CONFIG_ERROR',
                'PayU credentials not configured',
                500,
                { gateway: normalizedGateway }
              )
            );
          }

          const body = typeof rawBody === 'string' ? JSON.parse(rawBody) : rawBody;
          isValid = verifier.verifyPayuSignature(body, merchantKey, merchantSalt);
          break;
        }

        case 'upi': {
          // Try multiple header names for UPI signature
          let signature =
            req.headers[gatewayConfig.signatureHeader] ||
            req.headers[gatewayConfig.alternateHeaders[0]] ||
            req.headers[gatewayConfig.alternateHeaders[1]];

          const secret = process.env[gatewayConfig.secretEnv];

          if (!secret) {
            logger.error(
              { gateway: normalizedGateway },
              `${gatewayConfig.secretEnv} not configured`
            );
            return next(
              new AppError(
                'WEBHOOK_CONFIG_ERROR',
                'UPI webhook secret not configured',
                500,
                { gateway: normalizedGateway }
              )
            );
          }

          isValid = verifier.verifyUpiSignature(rawBody, signature, secret);
          break;
        }
      }

      if (!isValid) {
        logger.warn(
          {
            gateway: normalizedGateway,
            path: req.path,
            method: req.method,
          },
          'Webhook signature verification failed'
        );

        return next(
          new AppError(
            'INVALID_SIGNATURE',
            'Webhook signature verification failed',
            401,
            { gateway: normalizedGateway }
          )
        );
      }

      // Attach gateway info for handler
      req.webhookGateway = normalizedGateway;

      logger.debug(
        { gateway: normalizedGateway },
        'Webhook signature verified successfully'
      );

      next();
    } catch (error) {
      logger.error(
        { error: error.message, gateway: normalizedGateway },
        'Webhook verification middleware error'
      );

      next(error);
    }
  };
}

module.exports = createWebhookSignatureMiddleware;
