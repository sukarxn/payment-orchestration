const crypto = require('crypto');
const WebhookSignatureVerifier = require('../../services/webhook-signature-verifier.service');
const { AppError } = require('../../errors');

describe('WebhookSignatureVerifier', () => {
  let verifier;

  beforeEach(() => {
    verifier = new WebhookSignatureVerifier();
  });

  describe('Razorpay Signature Verification', () => {
    const webhookSecret = 'test-webhook-secret';
    const body = JSON.stringify({ id: '123', amount: 1000 });

    it('should verify valid Razorpay signature', () => {
      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(body)
        .digest('hex');

      const isValid = verifier.verifyRazorpaySignature(body, signature, webhookSecret);

      expect(isValid).toBe(true);
    });

    it('should reject invalid Razorpay signature', () => {
      const validSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(body)
        .digest('hex');

      const invalidSignature = 'invalid_signature_' + validSignature;

      const isValid = verifier.verifyRazorpaySignature(body, invalidSignature, webhookSecret);

      expect(isValid).toBe(false);
    });

    it('should throw error on missing inputs', () => {
      expect(() => verifier.verifyRazorpaySignature('', 'sig', 'secret')).toThrow(
        AppError
      );
      expect(() => verifier.verifyRazorpaySignature(body, '', 'secret')).toThrow(
        AppError
      );
      expect(() => verifier.verifyRazorpaySignature(body, 'sig', '')).toThrow(
        AppError
      );
    });

    it('should handle body as object', () => {
      const bodyObj = { id: '123', amount: 1000 };
      const bodyString = JSON.stringify(bodyObj);

      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(bodyString)
        .digest('hex');

      const isValid = verifier.verifyRazorpaySignature(bodyObj, signature, webhookSecret);

      expect(isValid).toBe(true);
    });

    it('should be resistant to timing attacks', () => {
      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(body)
        .digest('hex');

      // Both should complete in similar time regardless of where they differ
      const startTime1 = Date.now();
      verifier.verifyRazorpaySignature(body, signature, webhookSecret);
      const time1 = Date.now() - startTime1;

      const startTime2 = Date.now();
      verifier.verifyRazorpaySignature(body, 'a' + signature.slice(1), webhookSecret);
      const time2 = Date.now() - startTime2;

      // Timing should be similar (both should use constant-time comparison)
      // Allow ±10ms difference
      expect(Math.abs(time1 - time2)).toBeLessThan(10);
    });
  });

  describe('Stripe Signature Verification', () => {
    const webhookSecret = 'whsec_test_secret';
    const body = JSON.stringify({ type: 'charge.succeeded', id: 'evt_123' });
    const timestamp = Math.floor(Date.now() / 1000).toString();

    it('should verify valid Stripe signature', () => {
      const signedContent = `${timestamp}.${body}`;
      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(signedContent)
        .digest('hex');

      const signatureHeader = `t=${timestamp},v1=${signature}`;

      const isValid = verifier.verifyStripeSignature(
        body,
        signatureHeader,
        webhookSecret
      );

      expect(isValid).toBe(true);
    });

    it('should reject invalid Stripe signature', () => {
      const signedContent = `${timestamp}.${body}`;
      const validSignature = crypto
        .createHmac('sha256', webhookSecret)
        .update(signedContent)
        .digest('hex');

      const invalidSignature = 'invalid_' + validSignature;
      const signatureHeader = `t=${timestamp},v1=${invalidSignature}`;

      const isValid = verifier.verifyStripeSignature(
        body,
        signatureHeader,
        webhookSecret
      );

      expect(isValid).toBe(false);
    });

    it('should reject expired Stripe webhook (outside tolerance)', () => {
      const oldTimestamp = (
        Math.floor(Date.now() / 1000) - 600 // 10 minutes ago
      ).toString();

      const signedContent = `${oldTimestamp}.${body}`;
      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(signedContent)
        .digest('hex');

      const signatureHeader = `t=${oldTimestamp},v1=${signature}`;

      expect(() =>
        verifier.verifyStripeSignature(body, signatureHeader, webhookSecret, 300)
      ).toThrow(AppError);
    });

    it('should accept webhook within tolerance window', () => {
      const recentTimestamp = (
        Math.floor(Date.now() / 1000) - 60 // 1 minute ago
      ).toString();

      const signedContent = `${recentTimestamp}.${body}`;
      const signature = crypto
        .createHmac('sha256', webhookSecret)
        .update(signedContent)
        .digest('hex');

      const signatureHeader = `t=${recentTimestamp},v1=${signature}`;

      const isValid = verifier.verifyStripeSignature(
        body,
        signatureHeader,
        webhookSecret,
        300 // 5 minute tolerance
      );

      expect(isValid).toBe(true);
    });

    it('should handle malformed Stripe signature header', () => {
      const malformedHeader = 'invalid_format';

      expect(() =>
        verifier.verifyStripeSignature(body, malformedHeader, webhookSecret)
      ).toThrow(AppError);
    });

    it('should throw error on missing inputs', () => {
      const header = `t=${timestamp},v1=sig`;

      expect(() => verifier.verifyStripeSignature('', header, 'secret')).toThrow(
        AppError
      );
      expect(() => verifier.verifyStripeSignature(body, '', 'secret')).toThrow(
        AppError
      );
      expect(() => verifier.verifyStripeSignature(body, header, '')).toThrow(
        AppError
      );
    });
  });

  describe('PayU Signature Verification', () => {
    const merchantKey = 'merchant_key_123';
    const merchantSalt = 'merchant_salt_456';

    it('should verify valid PayU signature', () => {
      const response = {
        status: 'success',
        firstname: 'John',
        lastname: 'Doe',
        email: 'john@example.com',
        amount: '100.00',
        txnid: 'TXN123456',
        productinfo: 'Test Product',
        geturl: 'https://example.com',
        sp_key: 'key_123',
      };

      // Build hash string
      let hashString = merchantKey + '|' + merchantSalt;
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
        hashString += '|' + (response[field] || '');
      }
      hashString += '|' + merchantSalt;

      const expectedHash = crypto
        .createHash('sha512')
        .update(hashString)
        .digest('hex');

      const responseWithHash = {
        ...response,
        hash: expectedHash,
      };

      const isValid = verifier.verifyPayuSignature(
        responseWithHash,
        merchantKey,
        merchantSalt
      );

      expect(isValid).toBe(true);
    });

    it('should reject invalid PayU signature', () => {
      const response = {
        status: 'success',
        firstname: 'John',
        lastname: 'Doe',
        email: 'john@example.com',
        amount: '100.00',
        txnid: 'TXN123456',
        hash: 'invalid_hash_' + 'a'.repeat(100),
      };

      const isValid = verifier.verifyPayuSignature(
        response,
        merchantKey,
        merchantSalt
      );

      expect(isValid).toBe(false);
    });

    it('should throw error on missing hash', () => {
      const response = {
        status: 'success',
        firstname: 'John',
      };

      expect(() =>
        verifier.verifyPayuSignature(response, merchantKey, merchantSalt)
      ).toThrow(AppError);
    });

    it('should throw error on missing inputs', () => {
      expect(() =>
        verifier.verifyPayuSignature({}, merchantKey, merchantSalt)
      ).toThrow(AppError);
      expect(() =>
        verifier.verifyPayuSignature({ hash: 'sig' }, '', merchantSalt)
      ).toThrow(AppError);
      expect(() =>
        verifier.verifyPayuSignature({ hash: 'sig' }, merchantKey, '')
      ).toThrow(AppError);
    });
  });

  describe('UPI Signature Verification', () => {
    const apiKey = 'upi_api_key_secret';
    const body = JSON.stringify({
      transactionId: 'TXN123456',
      status: 'SUCCESS',
      amount: '100',
    });

    it('should verify valid UPI signature', () => {
      const signature = crypto
        .createHmac('sha256', apiKey)
        .update(body)
        .digest('hex');

      const isValid = verifier.verifyUpiSignature(body, signature, apiKey);

      expect(isValid).toBe(true);
    });

    it('should reject invalid UPI signature', () => {
      const validSignature = crypto
        .createHmac('sha256', apiKey)
        .update(body)
        .digest('hex');

      const invalidSignature = 'invalid_' + validSignature;

      const isValid = verifier.verifyUpiSignature(body, invalidSignature, apiKey);

      expect(isValid).toBe(false);
    });

    it('should throw error on missing inputs', () => {
      expect(() => verifier.verifyUpiSignature('', 'sig', apiKey)).toThrow(
        AppError
      );
      expect(() => verifier.verifyUpiSignature(body, '', apiKey)).toThrow(
        AppError
      );
      expect(() => verifier.verifyUpiSignature(body, 'sig', '')).toThrow(
        AppError
      );
    });

    it('should handle body as object', () => {
      const bodyObj = {
        transactionId: 'TXN123456',
        status: 'SUCCESS',
      };
      const bodyString = JSON.stringify(bodyObj);

      const signature = crypto
        .createHmac('sha256', apiKey)
        .update(bodyString)
        .digest('hex');

      const isValid = verifier.verifyUpiSignature(bodyObj, signature, apiKey);

      expect(isValid).toBe(true);
    });
  });

  describe('getVerificationMethod', () => {
    it('should return correct verification method for each gateway', () => {
      expect(verifier.getVerificationMethod('razorpay')).toBe(
        verifier.verifyRazorpaySignature
      );
      expect(verifier.getVerificationMethod('stripe')).toBe(verifier.verifyStripeSignature);
      expect(verifier.getVerificationMethod('payu')).toBe(verifier.verifyPayuSignature);
      expect(verifier.getVerificationMethod('upi')).toBe(verifier.verifyUpiSignature);
    });

    it('should be case insensitive', () => {
      expect(verifier.getVerificationMethod('RAZORPAY')).toBeDefined();
      expect(verifier.getVerificationMethod('Stripe')).toBeDefined();
      expect(verifier.getVerificationMethod('PAYU')).toBeDefined();
      expect(verifier.getVerificationMethod('UPI')).toBeDefined();
    });

    it('should return null for unknown gateway', () => {
      expect(verifier.getVerificationMethod('unknown')).toBeNull();
    });
  });

  describe('error handling', () => {
    it('should handle encoding errors gracefully', () => {
      // Create an invalid UTF-8 sequence
      const invalidBuffer = Buffer.from([0xFF, 0xFE]);

      // Should not throw, should return false
      const isValid = verifier.verifyRazorpaySignature(
        'body',
        invalidBuffer.toString(),
        'secret'
      );

      expect(isValid).toBe(false);
    });
  });
});
