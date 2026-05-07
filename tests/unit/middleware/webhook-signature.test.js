const crypto = require('crypto');
const createWebhookSignatureMiddleware = require('../../middleware/webhook-signature');
const { AppError } = require('../../errors');

// Mock environment variables
const originalEnv = process.env;

describe('Webhook Signature Middleware', () => {
  let middleware;
  let mockReq;
  let mockRes;
  let mockNext;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      RAZORPAY_WEBHOOK_SECRET: 'razorpay-secret',
      STRIPE_WEBHOOK_SECRET: 'stripe-secret',
      PAYU_MERCHANT_KEY: 'payu-key',
      PAYU_MERCHANT_SALT: 'payu-salt',
      UPI_WEBHOOK_SECRET: 'upi-secret',
    };

    mockReq = {
      headers: {},
      path: '/webhooks/razorpay',
      method: 'POST',
      body: { test: 'data' },
    };

    mockRes = {};
    mockNext = jest.fn();
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  describe('initialization', () => {
    it('should throw error if gateway not provided', () => {
      expect(() => createWebhookSignatureMiddleware(null)).toThrow();
      expect(() => createWebhookSignatureMiddleware('')).toThrow();
    });

    it('should throw error for unsupported gateway', () => {
      expect(() => createWebhookSignatureMiddleware('unsupported')).toThrow();
    });

    it('should create middleware for each supported gateway', () => {
      expect(() => createWebhookSignatureMiddleware('razorpay')).not.toThrow();
      expect(() => createWebhookSignatureMiddleware('stripe')).not.toThrow();
      expect(() => createWebhookSignatureMiddleware('payu')).not.toThrow();
      expect(() => createWebhookSignatureMiddleware('upi')).not.toThrow();
    });
  });

  describe('Razorpay webhook verification', () => {
    beforeEach(() => {
      middleware = createWebhookSignatureMiddleware('razorpay');
      mockReq.rawBody = JSON.stringify({ id: '123' });
    });

    it('should accept valid Razorpay signature', async () => {
      const signature = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-razorpay-signature'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
      expect(mockReq.webhookGateway).toBe('razorpay');
    });

    it('should reject invalid Razorpay signature with 401', async () => {
      mockReq.headers['x-razorpay-signature'] = 'invalid_signature';

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.statusCode).toBe(401);
      expect(error.code).toBe('INVALID_SIGNATURE');
    });

    it('should handle missing signature header', async () => {
      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    });

    it('should handle missing secret config', async () => {
      delete process.env.RAZORPAY_WEBHOOK_SECRET;

      const signature = crypto
        .createHmac('sha256', 'old-secret')
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-razorpay-signature'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.code).toBe('WEBHOOK_CONFIG_ERROR');
      expect(error.statusCode).toBe(500);
    });
  });

  describe('Stripe webhook verification', () => {
    beforeEach(() => {
      middleware = createWebhookSignatureMiddleware('stripe');
      mockReq.rawBody = JSON.stringify({ type: 'charge.succeeded' });
    });

    it('should accept valid Stripe signature', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      const signedContent = `${timestamp}.${mockReq.rawBody}`;
      const signature = crypto
        .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
        .update(signedContent)
        .digest('hex');

      mockReq.headers['stripe-signature'] = `t=${timestamp},v1=${signature}`;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
      expect(mockReq.webhookGateway).toBe('stripe');
    });

    it('should reject invalid Stripe signature with 401', async () => {
      const timestamp = Math.floor(Date.now() / 1000).toString();
      mockReq.headers['stripe-signature'] = `t=${timestamp},v1=invalid_signature`;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.statusCode).toBe(401);
      expect(error.code).toBe('INVALID_SIGNATURE');
    });

    it('should reject expired Stripe webhook', async () => {
      const oldTimestamp = (Math.floor(Date.now() / 1000) - 600).toString();
      const signedContent = `${oldTimestamp}.${mockReq.rawBody}`;
      const signature = crypto
        .createHmac('sha256', process.env.STRIPE_WEBHOOK_SECRET)
        .update(signedContent)
        .digest('hex');

      mockReq.headers['stripe-signature'] = `t=${oldTimestamp},v1=${signature}`;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    });

    it('should handle malformed Stripe signature header', async () => {
      mockReq.headers['stripe-signature'] = 'malformed_header';

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    });
  });

  describe('PayU webhook verification', () => {
    beforeEach(() => {
      middleware = createWebhookSignatureMiddleware('payu');
    });

    it('should accept valid PayU signature', async () => {
      const response = {
        status: 'success',
        firstname: 'John',
        lastname: 'Doe',
        email: 'john@example.com',
        amount: '100',
        txnid: 'TXN123',
      };

      let hashString = process.env.PAYU_MERCHANT_KEY + '|' + process.env.PAYU_MERCHANT_SALT;
      const fields = ['status', 'firstname', 'lastname', 'email', 'geturl', 'productinfo', 'amount', 'txnid', 'key', 'sp_key'];
      for (const field of fields) {
        hashString += '|' + (response[field] || '');
      }
      hashString += '|' + process.env.PAYU_MERCHANT_SALT;

      const hash = crypto
        .createHash('sha512')
        .update(hashString)
        .digest('hex');

      mockReq.rawBody = JSON.stringify({ ...response, hash });

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
      expect(mockReq.webhookGateway).toBe('payu');
    });

    it('should reject invalid PayU signature', async () => {
      mockReq.rawBody = JSON.stringify({
        status: 'success',
        hash: 'invalid_hash_' + 'a'.repeat(100),
      });

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.statusCode).toBe(401);
    });

    it('should handle missing PayU credentials', async () => {
      delete process.env.PAYU_MERCHANT_KEY;

      mockReq.rawBody = JSON.stringify({ hash: 'test' });

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.code).toBe('WEBHOOK_CONFIG_ERROR');
    });
  });

  describe('UPI webhook verification', () => {
    beforeEach(() => {
      middleware = createWebhookSignatureMiddleware('upi');
      mockReq.rawBody = JSON.stringify({ transactionId: 'TXN123' });
    });

    it('should accept valid UPI signature', async () => {
      const signature = crypto
        .createHmac('sha256', process.env.UPI_WEBHOOK_SECRET)
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-signature'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
      expect(mockReq.webhookGateway).toBe('upi');
    });

    it('should check alternate header names for UPI', async () => {
      const signature = crypto
        .createHmac('sha256', process.env.UPI_WEBHOOK_SECRET)
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-verify'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
    });

    it('should check x-upi-signature header', async () => {
      const signature = crypto
        .createHmac('sha256', process.env.UPI_WEBHOOK_SECRET)
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-upi-signature'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
    });

    it('should reject invalid UPI signature', async () => {
      mockReq.headers['x-signature'] = 'invalid_signature';

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.statusCode).toBe(401);
    });
  });

  describe('error handling', () => {
    it('should handle missing body', async () => {
      middleware = createWebhookSignatureMiddleware('razorpay');
      mockReq.rawBody = undefined;
      mockReq.body = undefined;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.code).toBe('INVALID_WEBHOOK');
    });

    it('should handle internal errors gracefully', async () => {
      middleware = createWebhookSignatureMiddleware('razorpay');
      mockReq.rawBody = null;

      // Mock an error during verification
      const originalJsonParse = JSON.parse;
      global.JSON.parse = jest.fn(() => {
        throw new Error('Parse error');
      });

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(Error));

      global.JSON.parse = originalJsonParse;
    });
  });

  describe('case insensitivity', () => {
    it('should handle uppercase gateway names', async () => {
      middleware = createWebhookSignatureMiddleware('RAZORPAY');
      mockReq.rawBody = JSON.stringify({ id: '123' });

      const signature = crypto
        .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
        .update(mockReq.rawBody)
        .digest('hex');

      mockReq.headers['x-razorpay-signature'] = signature;

      await middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith();
      expect(mockReq.webhookGateway).toBe('razorpay');
    });
  });
});
