const crypto = require('crypto');
const logger = require('../utils/logger');
const { AppError } = require('../errors');

/**
 * WebhookSignatureVerifier provides signature verification for payment gateways.
 * Implements secure verification methods for Razorpay, Stripe, PayU, and UPI.
 *
 * Security: Uses timing-safe comparison to prevent timing attacks
 */
class WebhookSignatureVerifier {
  constructor(gatewayConfig = {}) {
    this.gatewayConfig = gatewayConfig;
  }

  /**
   * Razorpay Webhook Signature Verification
   * Uses HMAC-SHA256 with webhook secret
   *
   * Header: X-Razorpay-Signature
   * Verification: HMAC-SHA256(body, secret)
   *
   * @param {string} body Raw request body (string or JSON)
   * @param {string} signature Signature from X-Razorpay-Signature header
   * @param {string} webhookSecret Razorpay webhook secret
   * @returns {boolean} True if signature is valid
   * @throws {AppError} On validation failure
   */
  verifyRazorpaySignature(body, signature, webhookSecret) {
    try {
      if (!body || !signature || !webhookSecret) {
        throw new AppError(
          'INVALID_SIGNATURE_INPUT',
          'Missing required signature verification inputs',
          400,
          { gateway: 'razorpay' }
        );
      }

      // Razorpay verifies against raw body string
      const bodyString = typeof body === 'string' ? body : JSON.stringify(body);

      // Compute HMAC-SHA256
      const expectedSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(bodyString)
        .digest('hex');

      // Timing-safe comparison
      const isValid = this._timingSafeEqual(signature, expectedSignature);

      if (!isValid) {
        logger.warn(
          { gateway: 'razorpay', signatureMatch: false },
          'Razorpay webhook signature verification failed'
        );
      }

      return isValid;
    } catch (error) {
      logger.error(
        { error: error.message, gateway: 'razorpay' },
        'Razorpay signature verification error'
      );
      throw error;
    }
  }

  /**
   * Stripe Webhook Signature Verification
   * Uses HMAC-SHA256 with timestamp
   *
   * Header: Stripe-Signature (format: t=timestamp,v1=signature)
   * Verification: HMAC-SHA256(timestamp.body, secret)
   *
   * @param {string} body Raw request body
   * @param {string} signatureHeader Stripe-Signature header (t=...,v1=...)
   * @param {string} webhookSecret Stripe webhook secret
   * @param {number} toleranceSeconds Max age of webhook (default: 300s)
   * @returns {boolean} True if signature is valid
   * @throws {AppError} On validation failure
   */
  verifyStripeSignature(body, signatureHeader, webhookSecret, toleranceSeconds = 300) {
    try {
      if (!body || !signatureHeader || !webhookSecret) {
        throw new AppError(
          'INVALID_SIGNATURE_INPUT',
          'Missing required signature verification inputs',
          400,
          { gateway: 'stripe' }
        );
      }

      // Parse Stripe-Signature header: "t=timestamp,v1=signature"
      const parts = signatureHeader.split(',').reduce((acc, part) => {
        const [key, value] = part.split('=');
        acc[key] = value;
        return acc;
      }, {});

      const timestamp = parts.t;
      const signature = parts.v1;

      if (!timestamp || !signature) {
        throw new AppError(
          'MALFORMED_SIGNATURE_HEADER',
          'Stripe-Signature header missing timestamp or signature',
          400,
          { gateway: 'stripe' }
        );
      }

      // Verify timestamp is within tolerance
      const signedTime = parseInt(timestamp, 10);
      const currentTime = Math.floor(Date.now() / 1000);
      const timeDiff = currentTime - signedTime;

      if (timeDiff > toleranceSeconds) {
        logger.warn(
          { gateway: 'stripe', timeDiff, tolerance: toleranceSeconds },
          'Stripe webhook timestamp outside tolerance window'
        );
        throw new AppError(
          'WEBHOOK_TIMESTAMP_EXPIRED',
          'Webhook timestamp is too old',
          400,
          { gateway: 'stripe', timeDiff, tolerance: toleranceSeconds }
        );
      }

      // Compute signature: HMAC-SHA256(timestamp.body, secret)
      const bodyString = typeof body === 'string' ? body : JSON.stringify(body);
      const signedContent = `${timestamp}.${bodyString}`;

      const expectedSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(signedContent)
        .digest('hex');

      // Timing-safe comparison
      const isValid = this._timingSafeEqual(signature, expectedSignature);

      if (!isValid) {
        logger.warn(
          { gateway: 'stripe', signatureMatch: false },
          'Stripe webhook signature verification failed'
        );
      }

      return isValid;
    } catch (error) {
      logger.error(
        { error: error.message, gateway: 'stripe' },
        'Stripe signature verification error'
      );
      throw error;
    }
  }

  /**
   * PayU Webhook Signature Verification
   * Uses SHA-512 hash with merchant key and salt
   *
   * Verification: SHA-512(merchantKey|salt|status|...|webhookSecret) for response
   * Different fields are hashed based on operation type
   *
   * @param {object} response PayU webhook response body
   * @param {string} merchantKey PayU merchant key
   * @param {string} merchantSalt PayU merchant salt
   * @returns {boolean} True if signature is valid
   * @throws {AppError} On validation failure
   */
  verifyPayuSignature(response, merchantKey, merchantSalt) {
    try {
      if (!response || !merchantKey || !merchantSalt) {
        throw new AppError(
          'INVALID_SIGNATURE_INPUT',
          'Missing required signature verification inputs',
          400,
          { gateway: 'payu' }
        );
      }

      const { hash, ...data } = response;

      if (!hash) {
        throw new AppError(
          'MISSING_SIGNATURE',
          'PayU webhook missing hash field',
          400,
          { gateway: 'payu' }
        );
      }

      // PayU hash computation for success response
      // Hash = SHA-512(merchantKey|salt|status|...|merchantSalt)
      let hashString = merchantKey;
      hashString += '|' + merchantSalt;

      // Add fields in specific order (varies by webhook type)
      // Standard order for payment response
      const fieldsToHash = [
        'status',
        'firstname',
        'lastname',
        'email',
        'geturl',
        'productinfo',
        'amount',
        'txnid',
        'key',
        'sp_key',
      ];

      for (const field of fieldsToHash) {
        if (data[field] !== undefined) {
          hashString += '|' + (data[field] || '');
        }
      }

      hashString += '|' + merchantSalt;

      // Compute SHA-512
      const expectedHash = crypto
        .createHash('sha512')
        .update(hashString)
        .digest('hex');

      // Timing-safe comparison
      const isValid = this._timingSafeEqual(hash, expectedHash);

      if (!isValid) {
        logger.warn(
          { gateway: 'payu', hashMatch: false },
          'PayU webhook signature verification failed'
        );
      }

      return isValid;
    } catch (error) {
      logger.error(
        { error: error.message, gateway: 'payu' },
        'PayU signature verification error'
      );
      throw error;
    }
  }

  /**
   * UPI Webhook Signature Verification
   * Uses HMAC-SHA256 (varies by provider)
   *
   * Different UPI providers may use different verification methods:
   * - NPCI: HMAC-SHA256 with APIkey
   * - Google Pay: HMAC-SHA256 with client secret
   * - PhonePe: HMAC-SHA256 with API key
   *
   * @param {string} body Raw request body
   * @param {string} signature Signature from X-Signature or X-VERIFY header
   * @param {string} apiKey UPI provider API key or secret
   * @returns {boolean} True if signature is valid
   * @throws {AppError} On validation failure
   */
  verifyUpiSignature(body, signature, apiKey) {
    try {
      if (!body || !signature || !apiKey) {
        throw new AppError(
          'INVALID_SIGNATURE_INPUT',
          'Missing required signature verification inputs',
          400,
          { gateway: 'upi' }
        );
      }

      // Standard UPI verification: HMAC-SHA256(body, apiKey)
      const bodyString = typeof body === 'string' ? body : JSON.stringify(body);

      const expectedSignature = crypto
        .createHmac('sha256', apiKey)
        .update(bodyString)
        .digest('hex');

      // Timing-safe comparison
      const isValid = this._timingSafeEqual(signature, expectedSignature);

      if (!isValid) {
        logger.warn(
          { gateway: 'upi', signatureMatch: false },
          'UPI webhook signature verification failed'
        );
      }

      return isValid;
    } catch (error) {
      logger.error(
        { error: error.message, gateway: 'upi' },
        'UPI signature verification error'
      );
      throw error;
    }
  }

  /**
   * Timing-safe string comparison to prevent timing attacks
   * @private
   */
  _timingSafeEqual(a, b) {
    try {
      const bufferA = Buffer.from(a, 'utf8');
      const bufferB = Buffer.from(b, 'utf8');

      if (bufferA.length !== bufferB.length) {
        return false;
      }

      return crypto.timingSafeEqual(bufferA, bufferB);
    } catch (error) {
      // If comparison fails (invalid encoding, etc), return false
      logger.debug(
        { error: error.message },
        'Timing-safe comparison failed'
      );
      return false;
    }
  }

  /**
   * Get verification method for a gateway
   * Returns function that can be used for verification
   *
   * @param {string} gateway Gateway name (razorpay, stripe, payu, upi)
   * @returns {function} Verification function
   */
  getVerificationMethod(gateway) {
    const methods = {
      razorpay: this.verifyRazorpaySignature.bind(this),
      stripe: this.verifyStripeSignature.bind(this),
      payu: this.verifyPayuSignature.bind(this),
      upi: this.verifyUpiSignature.bind(this),
    };

    return methods[gateway.toLowerCase()] || null;
  }
}

module.exports = WebhookSignatureVerifier;
