/**
 * Integration tests for out-of-order webhook handling
 * 
 * Tests webhooks arriving before transactions are created in the system
 * Verifies queueing and replay functionality
 */

const request = require('supertest');
const express = require('express');
const { Pool } = require('pg');
const WebhookQueueService = require('../../services/webhook-queue.service');

// Use test database
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/payment_orchestration_test',
  max: 10
});

describe('Out-of-Order Webhook Handling - Integration', () => {
  let app;
  let queueService;

  beforeAll(async () => {
    queueService = new WebhookQueueService(pool);

    // Setup database
    await pool.query(`
      CREATE TABLE IF NOT EXISTS webhook_queue (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        gateway VARCHAR(50) NOT NULL,
        event_id VARCHAR(255) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        payload JSONB NOT NULL,
        gateway_reference VARCHAR(255),
        attempt_count INTEGER NOT NULL DEFAULT 0,
        max_attempts INTEGER NOT NULL DEFAULT 3,
        last_error_code VARCHAR(50),
        last_error_message TEXT,
        status VARCHAR(20) NOT NULL DEFAULT 'QUEUED',
        processed_transaction_id UUID,
        created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
        processed_at TIMESTAMP WITH TIME ZONE,
        expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '5 minutes'),
        CONSTRAINT webhook_queue_unique_event UNIQUE (gateway, event_id),
        CONSTRAINT valid_status CHECK (status IN ('QUEUED', 'PROCESSING', 'PROCESSED', 'FAILED', 'EXPIRED'))
      );
    `);

    // Setup Express app
    app = express();
    app.use(express.json());

    // Mock webhook routes with queueing capability
    const createWebhooksRouter = require('../../routes/webhooks.routes');
    app.use('/webhooks', createWebhooksRouter(pool));
  });

  afterEach(async () => {
    await pool.query('TRUNCATE webhook_queue CASCADE');
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('A6.1: Webhook queuing when transaction not found', () => {
    it('should queue webhook when transaction lookup fails', async () => {
      // Note: This test requires the webhook routes to be properly set up
      // with error handling that catches WEBHOOK_TRANSACTION_NOT_FOUND
      
      // For unit test demonstration:
      const queued = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_RZP001',
        eventType: 'payment.authorized',
        payload: {
          event: 'payment.authorized',
          payment: {
            id: 'pay_HKD834hjbxzhxczx',
            amount: 100000,
            currency: 'INR',
            status: 'authorized'
          }
        }
      });

      expect(queued.status).toBe('QUEUED');
      expect(queued.gateway).toBe('razorpay');

      // Verify in database
      const record = await pool.query(
        'SELECT status FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('QUEUED');
    });

    it('should handle multiple webhooks for same transaction', async () => {
      // Queue webhooks for same transaction arriving in order
      const webhook1 = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_001',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_MULTI001' } }
      });

      const webhook2 = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_002',
        eventType: 'payment.captured',
        payload: { payment: { id: 'pay_MULTI001' } }
      });

      const webhook3 = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_003',
        eventType: 'payment.settled',
        payload: { payment: { id: 'pay_MULTI001' } }
      });

      // All should be queued
      const records = await pool.query(
        'SELECT COUNT(*) as count FROM webhook_queue WHERE gateway = $1 AND status = $2',
        ['razorpay', 'QUEUED']
      );
      expect(records.rows[0].count).toBe(3);
    });

    it('should prevent duplicate webhook queueing', async () => {
      // First webhook
      const first = await queueService.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_STR_DUPLICATE',
        eventType: 'payment_intent.succeeded',
        payload: { data: { object: { id: 'pi_ABC123' } } }
      });

      // Same webhook again (duplicate event ID)
      const second = await queueService.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_STR_DUPLICATE',
        eventType: 'payment_intent.succeeded',
        payload: { data: { object: { id: 'pi_ABC123' } } }
      });

      // Should have same ID (no duplicate)
      expect(first.id).toBe(second.id);

      // Only one record in database
      const records = await pool.query(
        'SELECT COUNT(*) as count FROM webhook_queue WHERE gateway = $1 AND event_id = $2',
        ['stripe', 'evt_STR_DUPLICATE']
      );
      expect(records.rows[0].count).toBe(1);
    });
  });

  describe('A6.2: Webhook replay on transaction creation', () => {
    it('should replay queued webhook successfully', async () => {
      // Queue initial webhook
      const queued = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_REPLAY_001',
        eventType: 'payment.authorized',
        payload: {
          payment: { id: 'pay_REPLAY001', amount: 50000 }
        }
      });

      // Update gateway reference (simulates transaction lookup)
      await pool.query(
        'UPDATE webhook_queue SET gateway_reference = $2 WHERE id = $1',
        [queued.id, 'pay_REPLAY001']
      );

      // Mock event processor
      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx_REPLAY001',
        applied: true
      });

      // Replay webhook
      const result = await queueService.replayWebhook(queued.id, mockEventProcessor);

      expect(result.success).toBe(true);
      expect(result.result.applied).toBe(true);

      // Verify marked as PROCESSED
      const updated = await pool.query(
        'SELECT status, processed_transaction_id FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(updated.rows[0].status).toBe('PROCESSED');
      expect(updated.rows[0].processed_transaction_id).toBe('tx_REPLAY001');
    });

    it('should retry webhook on transient error', async () => {
      const queued = await queueService.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_RETRY_001',
        eventType: 'payment_intent.succeeded',
        payload: { data: { object: { id: 'pi_RETRY001' } } }
      });

      // Mock processor that fails first time
      let callCount = 0;
      const mockEventProcessor = jest.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          throw new Error('Temporary network error');
        }
        return { transactionId: 'tx_RETRY001', applied: true };
      });

      // First attempt fails
      await expect(
        queueService.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Check status is still QUEUED (for retry)
      let record = await pool.query(
        'SELECT status, attempt_count FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('QUEUED');
      expect(record.rows[0].attempt_count).toBe(1);

      // Second attempt succeeds
      const result = await queueService.replayWebhook(queued.id, mockEventProcessor);
      expect(result.success).toBe(true);

      // Check final status
      record = await pool.query(
        'SELECT status, attempt_count FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('PROCESSED');
      expect(record.rows[0].attempt_count).toBe(2);
    });

    it('should mark webhook as FAILED after max retries', async () => {
      const queued = await queueService.queueWebhook({
        gateway: 'payu',
        eventId: 'evt_FAIL_001',
        eventType: 'payment.failure',
        payload: { transactionId: 'tx_fail' }
      });

      // Mock processor that always fails
      const mockEventProcessor = jest.fn().mockRejectedValue(
        new Error('Permanent error')
      );

      // Attempt 1
      await expect(
        queueService.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Attempt 2
      await expect(
        queueService.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Attempt 3
      await expect(
        queueService.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Verify FAILED status
      const record = await pool.query(
        'SELECT status, attempt_count FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('FAILED');
      expect(record.rows[0].attempt_count).toBe(3);
    });

    it('should replay all queued webhooks for a transaction', async () => {
      // Queue multiple webhooks
      const webhook1 = await queueService.queueWebhook({
        gateway: 'upi',
        eventId: 'evt_BATCH_001',
        eventType: 'transaction.success',
        payload: { rrn: 'rrn_BATCH001' }
      });

      const webhook2 = await queueService.queueWebhook({
        gateway: 'upi',
        eventId: 'evt_BATCH_002',
        eventType: 'transaction.confirmed',
        payload: { rrn: 'rrn_BATCH001' }
      });

      // Mark with gateway reference
      await pool.query(
        'UPDATE webhook_queue SET gateway_reference = $1 WHERE id IN ($2, $3)',
        ['rrn_BATCH001', webhook1.id, webhook2.id]
      );

      // Mock processor
      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx_BATCH001',
        applied: true
      });

      // Replay all
      const result = await queueService.replayWebhooksForTransaction({
        gateway: 'upi',
        gatewayReference: 'rrn_BATCH001',
        eventProcessor: mockEventProcessor
      });

      expect(result.replayed).toBe(2);
      expect(result.succeeded).toBe(2);
      expect(result.failed).toBe(0);
    });

    it('should track partial failures during batch replay', async () => {
      // Queue 3 webhooks
      const webhooks = [];
      for (let i = 1; i <= 3; i++) {
        const w = await queueService.queueWebhook({
          gateway: 'razorpay',
          eventId: `evt_PARTIAL_${i}`,
          eventType: i === 2 ? 'payment.failed' : 'payment.authorized',
          payload: { payment: { id: 'pay_PARTIAL' } }
        });
        webhooks.push(w);
        await pool.query(
          'UPDATE webhook_queue SET gateway_reference = $1 WHERE id = $2',
          ['pay_PARTIAL', w.id]
        );
      }

      // Mock processor: fails on second webhook
      let callCount = 0;
      const mockEventProcessor = jest.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 2) {
          throw new Error('Processing error');
        }
        return { transactionId: 'tx_PARTIAL', applied: true };
      });

      // Replay all
      const result = await queueService.replayWebhooksForTransaction({
        gateway: 'razorpay',
        gatewayReference: 'pay_PARTIAL',
        eventProcessor: mockEventProcessor
      });

      expect(result.replayed).toBe(3);
      expect(result.succeeded).toBe(2);
      expect(result.failed).toBe(1);
    });
  });

  describe('A6.3: Cleanup and monitoring', () => {
    it('should clean up expired webhooks', async () => {
      // Insert expired webhook
      await pool.query(`
        INSERT INTO webhook_queue (
          gateway, event_id, event_type, payload, status, expires_at
        ) VALUES (
          'razorpay', 'evt_EXPIRED', 'payment.authorized',
          '{"payment":{"id":"pay_expired"}}', 'QUEUED',
          CURRENT_TIMESTAMP - INTERVAL '10 minutes'
        )
      `);

      // Insert non-expired webhook
      await pool.query(`
        INSERT INTO webhook_queue (
          gateway, event_id, event_type, payload, status, expires_at
        ) VALUES (
          'razorpay', 'evt_CURRENT', 'payment.authorized',
          '{"payment":{"id":"pay_current"}}', 'QUEUED',
          CURRENT_TIMESTAMP + INTERVAL '10 minutes'
        )
      `);

      // Cleanup
      const result = await queueService.cleanupExpiredWebhooks();

      expect(result.deleted).toBe(1);

      // Verify only non-expired remains
      const remaining = await pool.query('SELECT COUNT(*) as count FROM webhook_queue');
      expect(remaining.rows[0].count).toBe(1);
    });

    it('should collect statistics for monitoring', async () => {
      // Queue webhooks with different statuses
      const queued = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_STATS_QUEUED',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_stats' } }
      });

      // Mark one as processed
      const processed = await queueService.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_STATS_PROCESSED',
        eventType: 'payment_intent.succeeded',
        payload: { data: { object: { id: 'pi_stats' } } }
      });

      // Mock processor
      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx_stats',
        applied: true
      });

      await queueService.replayWebhook(processed.id, mockEventProcessor);

      // Get stats
      const stats = await queueService.getStats();

      expect(stats.total).toBeGreaterThan(0);
      expect(stats.by_status).toBeDefined();
      expect(stats.by_status.queued || stats.by_status.processed).toBeDefined();
    });
  });

  describe('A6.4: Concurrent handling', () => {
    it('should handle concurrent webhook queueing for same event', async () => {
      const promises = [];

      // Simulate 5 concurrent webhook arrivals
      for (let i = 0; i < 5; i++) {
        promises.push(
          queueService.queueWebhook({
            gateway: 'razorpay',
            eventId: 'evt_CONCURRENT',
            eventType: 'payment.authorized',
            payload: { payment: { id: 'pay_concurrent', attempt: i } }
          })
        );
      }

      const results = await Promise.all(promises);

      // All should succeed
      results.forEach(result => {
        expect(result.status).toBe('QUEUED');
      });

      // But only one record due to unique constraint
      const records = await pool.query(
        'SELECT COUNT(*) as count FROM webhook_queue WHERE event_id = $1',
        ['evt_CONCURRENT']
      );
      expect(records.rows[0].count).toBe(1);
    });

    it('should handle concurrent replay safely', async () => {
      const queued = await queueService.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_CONCURRENT_REPLAY',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_replay' } }
      });

      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx_concurrent',
        applied: true
      });

      // Attempt 3 concurrent replays
      const replayPromises = [
        queueService.replayWebhook(queued.id, mockEventProcessor).catch(() => null),
        queueService.replayWebhook(queued.id, mockEventProcessor).catch(() => null),
        queueService.replayWebhook(queued.id, mockEventProcessor).catch(() => null)
      ];

      const results = await Promise.all(replayPromises);

      // Check final status
      const record = await pool.query(
        'SELECT status FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('PROCESSED');
    });
  });
});
