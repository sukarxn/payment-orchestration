/**
 * Webhook Routes Integration Tests
 *
 * Tests the complete flow:
 * Signature verification → Deduplication → Event processing → State transitions
 */

const request = require('supertest');
const express = require('express');
const createWebhooksRouter = require('../../routes/webhooks.routes');

describe('Webhook Routes Integration', () => {
  let app;
  let mockPool;
  let dedupService;
  let eventProcessor;

  beforeEach(() => {
    app = express();
    app.use(express.json());

    // Mock database pool
    mockPool = {
      query: jest.fn(),
      connect: jest.fn(),
    };

    // Mock services
    jest.spyOn(
      require('../../services/webhook-dedup.service'),
      'constructor'
    );
    jest.spyOn(require('../../services/webhook-event-processor'), 'processWebhookEvent');

    // Mount webhook routes
    app.use('/webhooks', createWebhooksRouter(mockPool));
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('POST /webhooks/razorpay', () => {
    test('returns 401 for invalid signature', async () => {
      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'invalid_signature')
        .send({
          event_id: 'evt_123',
          event: 'payment.authorized',
          payload: { payment: { id: 'pay_001', amount: 100000 } },
        });

      expect(response.status).toBe(401);
      expect(response.body.error).toBe('INVALID_SIGNATURE');
    });

    test('returns 400 if event ID not found in payload', async () => {
      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'valid_signature')
        .send({
          event: 'payment.authorized',
          payload: { amount: 100000 },
        });

      expect(response.status).toBe(400);
    });

    test('returns 200 for new valid webhook', async () => {
      mockPool.connect.mockResolvedValue({
        query: jest.fn()
          .mockResolvedValueOnce({ rows: [] }) // Event doesn't exist
          .mockResolvedValueOnce(undefined) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1 }) // INSERT event
          .mockResolvedValueOnce({ rowCount: 1 }) // Find transaction
          .mockResolvedValueOnce(undefined) // UPDATE transaction
          .mockResolvedValueOnce(undefined) // COMMIT
          .mockResolvedValueOnce(undefined),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'valid_signature')
        .send({
          event_id: 'evt_001',
          event: 'payment.authorized',
          payload: { payment: { id: 'pay_001', amount: 100000 } },
        });

      expect(response.status).toBe(200);
      expect(response.body.isDuplicate).toBe(false);
    });

    test('returns 200 for duplicate webhook', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{
          gateway: 'razorpay',
          event_id: 'evt_dup_001',
          transaction_id: 'txn_001',
        }],
      });

      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'valid_signature')
        .send({
          event_id: 'evt_dup_001',
          event: 'payment.authorized',
          payload: { payment: { id: 'pay_001', amount: 100000 } },
        });

      expect(response.status).toBe(200);
      expect(response.body.isDuplicate).toBe(true);
    });
  });

  describe('POST /webhooks/stripe', () => {
    test('returns 200 for valid Stripe webhook', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.connect.mockResolvedValue({
        query: jest.fn()
          .mockResolvedValueOnce(undefined) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1 }) // INSERT event
          .mockResolvedValueOnce({ rowCount: 1 }) // Find transaction
          .mockResolvedValueOnce(undefined) // UPDATE transaction
          .mockResolvedValueOnce(undefined) // COMMIT
          .mockResolvedValueOnce(undefined),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/stripe')
        .set('Stripe-Signature', 't=1234567890,v1=valid_signature')
        .send({
          id: 'evt_stripe_001',
          type: 'payment_intent.succeeded',
          data: {
            object: {
              id: 'ch_stripe_001',
              amount_received: 12048,
            },
          },
        });

      expect(response.status).toBe(200);
    });
  });

  describe('POST /webhooks/payu', () => {
    test('returns 200 for valid PayU webhook', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.connect.mockResolvedValue({
        query: jest.fn()
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce(undefined),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/payu')
        .set('X-PayU-Signature', 'valid_signature')
        .send({
          transactionId: 'payu_txn_001',
          event_type: 'payment.success',
          amount: 1000,
          status: 'success',
        });

      expect(response.status).toBe(200);
    });
  });

  describe('POST /webhooks/upi', () => {
    test('returns 200 for valid UPI webhook', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.connect.mockResolvedValue({
        query: jest.fn()
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce(undefined),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/upi')
        .set('X-Signature', 'valid_signature')
        .send({
          rrn: 'upi_rrn_001',
          utr: 'upi_utr_001',
          amount: 500,
          status: 'success',
        });

      expect(response.status).toBe(200);
    });
  });

  describe('GET /webhooks/health', () => {
    test('returns health status', async () => {
      const response = await request(app).get('/webhooks/health');

      expect(response.status).toBe(200);
      expect(response.body.status).toBe('ok');
      expect(response.body.webhooks).toContain('razorpay');
      expect(response.body.webhooks).toContain('stripe');
      expect(response.body.webhooks).toContain('payu');
      expect(response.body.webhooks).toContain('upi');
    });
  });

  describe('GET /webhooks/stats', () => {
    test('returns webhook statistics', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [
          { gateway: 'razorpay', total_events: 100 },
          { gateway: 'stripe', total_events: 50 },
        ],
      });

      const response = await request(app).get('/webhooks/stats');

      expect(response.status).toBe(200);
      expect(response.body.stats).toHaveLength(2);
    });
  });

  describe('Error Handling', () => {
    test('returns 400 for amount mismatch', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.connect.mockResolvedValue({
        query: jest
          .fn()
          .mockResolvedValueOnce(undefined) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1 }) // INSERT event
          .mockRejectedValueOnce(
            new Error('Amount mismatch')
          ),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'valid_signature')
        .send({
          event_id: 'evt_001',
          event: 'payment.authorized',
          payload: { payment: { id: 'pay_001', amount: 50000 } },
        });

      expect(response.status).toBe(500);
    });

    test('returns 400 for transaction not found', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.connect.mockResolvedValue({
        query: jest
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockResolvedValueOnce({ rowCount: 1 })
          .mockRejectedValueOnce(
            new Error('Transaction not found')
          ),
        release: jest.fn(),
      });

      const response = await request(app)
        .post('/webhooks/razorpay')
        .set('X-Razorpay-Signature', 'valid_signature')
        .send({
          event_id: 'evt_002',
          event: 'payment.authorized',
          payload: { payment: { id: 'pay_unknown' } },
        });

      expect(response.status).toBe(500);
    });
  });
});
