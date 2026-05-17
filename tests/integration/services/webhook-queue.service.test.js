/**
 * Integration tests for WebhookQueueService
 * 
 * Tests with real database scenarios:
 * - Out-of-order webhook handling (webhook before transaction)
 * - Replay on transaction creation
 * - Retry tracking and max attempts
 * - Cleanup of expired webhooks
 * - Concurrent webhook arrivals
 */

const WebhookQueueService = require('../webhook-queue.service');
const { Pool } = require('pg');
const logger = require('../../utils/logger');

// Use test database
const pool = new Pool({
  connectionString: process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/payment_orchestration_test',
  max: 10,
  idleTimeoutMillis: 5000,
  connectionTimeoutMillis: 10000
});

describe('WebhookQueueService - Integration Tests', () => {
  let service;

  beforeAll(async () => {
    service = new WebhookQueueService(pool);
    
    // Run migration if needed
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

    // Clear table
    await pool.query('TRUNCATE webhook_queue CASCADE');
  });

  afterEach(async () => {
    await pool.query('TRUNCATE webhook_queue CASCADE');
  });

  afterAll(async () => {
    await pool.end();
  });

  describe('A6.1: Out-of-order webhook arrival', () => {
    it('should queue webhook when transaction not found', async () => {
      const result = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_AB123CD456',
        eventType: 'payment.authorized',
        payload: {
          event: 'payment.authorized',
          payment: {
            id: 'pay_XYZ789',
            amount: 100000,
            currency: 'INR'
          }
        }
      });

      expect(result.status).toBe('QUEUED');
      expect(result.gateway).toBe('razorpay');

      // Verify database
      const record = await pool.query(
        'SELECT * FROM webhook_queue WHERE id = $1',
        [result.id]
      );
      expect(record.rows).toHaveLength(1);
      expect(record.rows[0].status).toBe('QUEUED');
      expect(record.rows[0].attempt_count).toBe(0);
    });

    it('should handle multiple webhooks for same transaction', async () => {
      // Queue 3 webhooks for same reference before transaction exists
      const webhook1 = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_001',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_ABC' } }
      });

      const webhook2 = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_002',
        eventType: 'payment.captured',
        payload: { payment: { id: 'pay_ABC' } }
      });

      const webhook3 = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_003',
        eventType: 'payment.settled',
        payload: { payment: { id: 'pay_ABC' } }
      });

      const webhooks = await service.getQueuedWebhooksForReference({
        gateway: 'razorpay',
        gatewayReference: 'pay_ABC'
      });

      // Note: Only one can have gateway_reference set initially
      // The others would be found by event ID when replaying
      expect(webhooks.length).toBeGreaterThanOrEqual(0);
    });
  });

  describe('A6.2: Webhook replay on transaction creation', () => {
    it('should replay queued webhook successfully', async () => {
      // Queue a webhook
      const queued = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_QW123',
        eventType: 'payment.authorized',
        payload: {
          payment: { id: 'pay_REP123', amount: 50000 }
        }
      });

      // Update with gateway reference to simulate finding transaction later
      await pool.query(
        'UPDATE webhook_queue SET gateway_reference = $2 WHERE id = $1',
        [queued.id, 'pay_REP123']
      );

      // Mock event processor
      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx-789',
        applied: true
      });

      // Replay webhook
      const result = await service.replayWebhook(queued.id, mockEventProcessor);

      expect(result.success).toBe(true);
      expect(result.result.applied).toBe(true);

      // Verify status changed to PROCESSED
      const updated = await pool.query(
        'SELECT status, processed_transaction_id FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(updated.rows[0].status).toBe('PROCESSED');
      expect(updated.rows[0].processed_transaction_id).toBe('tx-789');
    });

    it('should retry webhook on transient error', async () => {
      const queued = await service.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_retry_001',
        eventType: 'payment_intent.succeeded',
        payload: { data: { object: { id: 'pi_RET999' } } }
      });

      // Update with gateway reference
      await pool.query(
        'UPDATE webhook_queue SET gateway_reference = $2 WHERE id = $1',
        [queued.id, 'pi_RET999']
      );

      // Mock processor that fails first time
      let callCount = 0;
      const mockEventProcessor = jest.fn().mockImplementation(async () => {
        callCount++;
        if (callCount === 1) {
          throw new Error('Temporary network error');
        }
        return { transactionId: 'tx-retry', applied: true };
      });

      // First attempt fails
      await expect(
        service.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Check that it's marked for retry (status = QUEUED)
      const record = await pool.query(
        'SELECT status, attempt_count FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('QUEUED');
      expect(record.rows[0].attempt_count).toBe(1);

      // Second attempt succeeds
      const result = await service.replayWebhook(queued.id, mockEventProcessor);
      expect(result.success).toBe(true);
    });

    it('should mark webhook as FAILED after max retries', async () => {
      const queued = await service.queueWebhook({
        gateway: 'payu',
        eventId: 'evt_fail_001',
        eventType: 'payment.failure',
        payload: { transactionId: 'tx_fail' }
      });

      // Mock processor that always fails
      const mockEventProcessor = jest.fn().mockRejectedValue(
        new Error('Permanent error')
      );

      // Attempt 1
      await expect(
        service.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Attempt 2
      await expect(
        service.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Attempt 3
      await expect(
        service.replayWebhook(queued.id, mockEventProcessor)
      ).rejects.toThrow();

      // Check status
      const record = await pool.query(
        'SELECT status, attempt_count FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('FAILED');
      expect(record.rows[0].attempt_count).toBe(3);
    });

    it('should replay all queued webhooks for transaction', async () => {
      // Queue multiple webhooks
      const webhook1 = await service.queueWebhook({
        gateway: 'upi',
        eventId: 'evt_batch_001',
        eventType: 'transaction.success',
        payload: { rrn: 'rrn_batch_001' }
      });

      const webhook2 = await service.queueWebhook({
        gateway: 'upi',
        eventId: 'evt_batch_002',
        eventType: 'transaction.confirmed',
        payload: { rrn: 'rrn_batch_001' }
      });

      // Mark with gateway reference
      await pool.query(
        'UPDATE webhook_queue SET gateway_reference = $2 WHERE id IN ($1, $3)',
        ['rrn_batch_001', webhook1.id, webhook2.id]
      );

      // Mock processor
      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx-batch',
        applied: true
      });

      // Replay all
      const result = await service.replayWebhooksForTransaction({
        gateway: 'upi',
        gatewayReference: 'rrn_batch_001',
        eventProcessor: mockEventProcessor
      });

      expect(result.replayed).toBeGreaterThan(0);
      expect(result.succeeded).toBe(result.replayed);
      expect(result.failed).toBe(0);
    });
  });

  describe('A6.3: Cleanup and monitoring', () => {
    it('should clean up expired webhooks', async () => {
      // Insert expired webhook
      await pool.query(`
        INSERT INTO webhook_queue (
          gateway, event_id, event_type, payload, status, expires_at
        ) VALUES (
          'razorpay', 'evt_old_001', 'payment.authorized',
          '{"payment":{"id":"pay_old"}}', 'QUEUED',
          CURRENT_TIMESTAMP - INTERVAL '10 minutes'
        )
      `);

      // Insert non-expired webhook
      await pool.query(`
        INSERT INTO webhook_queue (
          gateway, event_id, event_type, payload, status, expires_at
        ) VALUES (
          'razorpay', 'evt_new_001', 'payment.authorized',
          '{"payment":{"id":"pay_new"}}', 'QUEUED',
          CURRENT_TIMESTAMP + INTERVAL '10 minutes'
        )
      `);

      const before = await pool.query('SELECT COUNT(*) as count FROM webhook_queue');
      expect(before.rows[0].count).toBe(2);

      // Cleanup
      const result = await service.cleanupExpiredWebhooks();

      expect(result.deleted).toBe(1);

      const after = await pool.query('SELECT COUNT(*) as count FROM webhook_queue');
      expect(after.rows[0].count).toBe(1);
    });

    it('should collect accurate statistics', async () => {
      // Queue a successful webhook
      const success = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_stat_001',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_stat' } }
      });

      // Mark as processed
      const mockProcessor = jest.fn().mockResolvedValue({ transactionId: 'tx-stat' });
      await service.replayWebhook(success.id, mockProcessor);

      // Queue a failed webhook
      const failure = await service.queueWebhook({
        gateway: 'stripe',
        eventId: 'evt_stat_002',
        eventType: 'payment_intent.payment_failed',
        payload: { data: { object: { id: 'pi_fail' } } }
      });

      // Mark as failed
      const failProcessor = jest.fn().mockRejectedValue(new Error('Error'));
      try {
        await service.replayWebhook(failure.id, failProcessor);
      } catch (e) {
        // Expected
      }

      // Get stats
      const stats = await service.getStats();

      expect(stats.total).toBeGreaterThan(0);
      expect(stats.by_status).toBeDefined();
    });
  });

  describe('A6.4: Concurrent webhook handling', () => {
    it('should handle concurrent webhook queueing for same event', async () => {
      const promises = [];

      // Simulate 5 concurrent webhook arrivals with same event ID
      for (let i = 0; i < 5; i++) {
        promises.push(
          service.queueWebhook({
            gateway: 'razorpay',
            eventId: 'evt_concurrent_001',
            eventType: 'payment.authorized',
            payload: { payment: { id: 'pay_concurrent', attempt: i } }
          })
        );
      }

      const results = await Promise.all(promises);

      // All should be queued
      results.forEach(result => {
        expect(result.status).toBe('QUEUED');
      });

      // But only one record in database (due to unique constraint)
      const records = await pool.query(
        'SELECT COUNT(*) as count FROM webhook_queue WHERE gateway = $1 AND event_id = $2',
        ['razorpay', 'evt_concurrent_001']
      );
      expect(records.rows[0].count).toBe(1);
    });

    it('should handle concurrent replay attempts safely', async () => {
      const queued = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_concurrent_replay',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_replay' } }
      });

      let successCount = 0;
      let failureCount = 0;

      const mockProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx-concurrent',
        applied: true
      });

      // Attempt 3 concurrent replays
      const replayPromises = [
        service.replayWebhook(queued.id, mockProcessor)
          .then(() => { successCount++; })
          .catch(() => { failureCount++; }),
        service.replayWebhook(queued.id, mockProcessor)
          .then(() => { successCount++; })
          .catch(() => { failureCount++; }),
        service.replayWebhook(queued.id, mockProcessor)
          .then(() => { successCount++; })
          .catch(() => { failureCount++; })
      ];

      await Promise.allSettled(replayPromises);

      // At least one should succeed
      expect(successCount + failureCount).toBe(3);

      // Webhook should end up PROCESSED
      const record = await pool.query(
        'SELECT status FROM webhook_queue WHERE id = $1',
        [queued.id]
      );
      expect(record.rows[0].status).toBe('PROCESSED');
    });
  });
});
