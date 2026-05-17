/**
 * Unit tests for WebhookQueueService
 * 
 * Tests:
 * - Queueing webhooks
 * - Retrieving queued webhooks
 * - Processing tracking (PROCESSING, PROCESSED, FAILED)
 * - Attempt counting and max retries
 * - Error handling
 * - Cleanup of expired webhooks
 */

const WebhookQueueService = require('../webhook-queue.service');
const AppError = require('../../errors/AppError');

describe('WebhookQueueService', () => {
  let service;
  let mockPool;

  beforeEach(() => {
    mockPool = {
      connect: jest.fn()
    };
    service = new WebhookQueueService(mockPool);
  });

  describe('queueWebhook', () => {
    it('should queue a new webhook with QUEUED status', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [{
            id: 'queue-123',
            gateway: 'razorpay',
            event_id: 'evt_123',
            status: 'QUEUED',
            created_at: new Date()
          }]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_123',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_123' } }
      });

      expect(result.status).toBe('QUEUED');
      expect(result.gateway).toBe('razorpay');
      expect(mockClient.release).toHaveBeenCalled();
    });

    it('should handle duplicate webhook on conflict', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [{
            id: 'queue-123',
            gateway: 'razorpay',
            event_id: 'evt_123',
            status: 'QUEUED',
            created_at: new Date()
          }]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      // First call
      await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_123',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_123' } }
      });

      // Second call with same event ID
      const result = await service.queueWebhook({
        gateway: 'razorpay',
        eventId: 'evt_123',
        eventType: 'payment.authorized',
        payload: { payment: { id: 'pay_123' } }
      });

      expect(result.status).toBe('QUEUED');
      expect(mockClient.query).toHaveBeenCalledTimes(2);
    });
  });

  describe('getQueuedWebhooksForReference', () => {
    it('should return queued webhooks for a gateway reference', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [
            {
              id: 'queue-1',
              gateway: 'razorpay',
              event_id: 'evt_123',
              event_type: 'payment.authorized',
              payload: '{"payment":{"id":"pay_abc"}}',
              attempt_count: 0,
              expires_at: new Date(Date.now() + 60000)
            }
          ]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.getQueuedWebhooksForReference({
        gateway: 'razorpay',
        gatewayReference: 'pay_abc'
      });

      expect(result).toHaveLength(1);
      expect(result[0].event_id).toBe('evt_123');
      expect(result[0].payload).toEqual({ payment: { id: 'pay_abc' } });
    });

    it('should exclude expired webhooks', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: []
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.getQueuedWebhooksForReference({
        gateway: 'razorpay',
        gatewayReference: 'pay_abc'
      });

      expect(result).toHaveLength(0);
      const query = mockClient.query.mock.calls[0][0];
      expect(query).toContain('expires_at > CURRENT_TIMESTAMP');
    });

    it('should only return QUEUED webhooks', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: []
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      await service.getQueuedWebhooksForReference({
        gateway: 'razorpay',
        gatewayReference: 'pay_abc'
      });

      const query = mockClient.query.mock.calls[0][0];
      expect(query).toContain("status = 'QUEUED'");
    });
  });

  describe('markProcessing', () => {
    it('should increment attempt count and set status to PROCESSING', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [{
            id: 'queue-123',
            attempt_count: 1,
            max_attempts: 3
          }]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.markProcessing('queue-123');

      expect(result.attempt_count).toBe(1);
      expect(result.max_attempts).toBe(3);
    });

    it('should throw error if queue record not found', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: []
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      await expect(service.markProcessing('nonexistent')).rejects.toThrow(AppError);
    });
  });

  describe('markProcessed', () => {
    it('should mark webhook as PROCESSED with transaction ID', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [{
            id: 'queue-123',
            status: 'PROCESSED',
            processed_at: new Date()
          }]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.markProcessed('queue-123', 'tx-456');

      expect(result.status).toBe('PROCESSED');
      const query = mockClient.query.mock.calls[0][0];
      expect(query).toContain('processed_transaction_id = $2');
    });

    it('should clear error messages on successful processing', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [{
            id: 'queue-123',
            status: 'PROCESSED',
            processed_at: new Date()
          }]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      await service.markProcessed('queue-123', 'tx-456');

      const query = mockClient.query.mock.calls[0][0];
      expect(query).toContain('last_error_code = NULL');
      expect(query).toContain('last_error_message = NULL');
    });
  });

  describe('markFailed', () => {
    it('should mark as QUEUED if under max attempts', async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({
            rows: [{ attempt_count: 1, max_attempts: 3 }]
          })
          .mockResolvedValueOnce({
            rows: [{
              id: 'queue-123',
              status: 'QUEUED',
              attempt_count: 1,
              max_attempts: 3
            }]
          });
        client.release = jest.fn();
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.markFailed('queue-123', {
        code: 'TX_NOT_FOUND',
        message: 'Transaction not found'
      });

      expect(result.status).toBe('QUEUED');
    });

    it('should mark as FAILED if max attempts exceeded', async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({
            rows: [{ attempt_count: 3, max_attempts: 3 }]
          })
          .mockResolvedValueOnce({
            rows: [{
              id: 'queue-123',
              status: 'FAILED',
              attempt_count: 3,
              max_attempts: 3
            }]
          });
        client.release = jest.fn();
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.markFailed('queue-123', {
        code: 'TX_NOT_FOUND',
        message: 'Transaction not found'
      });

      expect(result.status).toBe('FAILED');
    });

    it('should store error details', async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({
            rows: [{ attempt_count: 1, max_attempts: 3 }]
          })
          .mockResolvedValueOnce({
            rows: [{
              id: 'queue-123',
              status: 'QUEUED',
              attempt_count: 1,
              max_attempts: 3
            }]
          });
        client.release = jest.fn();
      };
      mockPool.connect.mockResolvedValue(mockClient);

      await service.markFailed('queue-123', {
        code: 'NETWORK_ERROR',
        message: 'Connection timeout'
      });

      const updateQuery = mockClient.query.mock.calls[1][0];
      expect(updateQuery).toContain('last_error_code = $3');
      expect(updateQuery).toContain('last_error_message = $4');
    });
  });

  describe('replayWebhook', () => {
    it('should successfully replay a webhook', async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({
            rows: [{ id: 'queue-123', attempt_count: 1, max_attempts: 3 }]
          })
          .mockResolvedValueOnce({
            rows: [{
              id: 'queue-123',
              gateway: 'razorpay',
              event_id: 'evt_123',
              event_type: 'payment.authorized',
              payload: '{"payment":{"id":"pay_123","amount":100000}}',
              processed_transaction_id: 'tx-456'
            }]
          });
        client.release = jest.fn();
      };

      mockPool.connect
        .mockResolvedValueOnce(mockClient)
        .mockResolvedValueOnce(mockClient)
        .mockResolvedValueOnce(mockClient);

      const mockEventProcessor = jest.fn().mockResolvedValue({
        transactionId: 'tx-456',
        applied: true
      });

      // Mock markProcessed
      service.markProcessed = jest.fn().mockResolvedValue({
        status: 'PROCESSED'
      });

      const result = await service.replayWebhook('queue-123', mockEventProcessor);

      expect(result.success).toBe(true);
      expect(result.result.applied).toBe(true);
      expect(service.markProcessed).toHaveBeenCalledWith('queue-123', 'tx-456');
    });

    it('should handle replay errors and mark as failed', async () => {
      const mockClient = {
        query: jest.fn()
          .mockResolvedValueOnce({
            rows: [{ id: 'queue-123', attempt_count: 1, max_attempts: 3 }]
          })
          .mockResolvedValueOnce({
            rows: [{
              id: 'queue-123',
              gateway: 'razorpay',
              event_id: 'evt_123',
              event_type: 'payment.authorized',
              payload: '{"payment":{"id":"pay_123"}}',
              processed_transaction_id: null
            }]
          });
        client.release = jest.fn();
      };

      mockPool.connect
        .mockResolvedValueOnce(mockClient)
        .mockResolvedValueOnce(mockClient);

      const mockEventProcessor = jest.fn().mockRejectedValue(
        new AppError('WEBHOOK_AMOUNT_MISMATCH', 'Amount mismatch')
      );

      service.markFailed = jest.fn().mockResolvedValue({
        status: 'QUEUED'
      });

      await expect(
        service.replayWebhook('queue-123', mockEventProcessor)
      ).rejects.toThrow();

      expect(service.markFailed).toHaveBeenCalled();
    });
  });

  describe('replayWebhooksForTransaction', () => {
    it('should replay all queued webhooks for a transaction', async () => {
      service.getQueuedWebhooksForReference = jest.fn().mockResolvedValue([
        {
          id: 'queue-1',
          gateway: 'razorpay',
          event_id: 'evt_123',
          event_type: 'payment.authorized',
          payload: { payment: { id: 'pay_123' } }
        }
      ]);

      service.replayWebhook = jest.fn().mockResolvedValue({
        success: true
      });

      const result = await service.replayWebhooksForTransaction({
        gateway: 'razorpay',
        gatewayReference: 'pay_123',
        eventProcessor: jest.fn()
      });

      expect(result.replayed).toBe(1);
      expect(result.succeeded).toBe(1);
      expect(result.failed).toBe(0);
    });

    it('should return early if no queued webhooks', async () => {
      service.getQueuedWebhooksForReference = jest.fn().mockResolvedValue([]);

      const result = await service.replayWebhooksForTransaction({
        gateway: 'razorpay',
        gatewayReference: 'pay_123',
        eventProcessor: jest.fn()
      });

      expect(result.replayed).toBe(0);
      expect(result.succeeded).toBe(0);
      expect(result.failed).toBe(0);
    });

    it('should track partial failures', async () => {
      service.getQueuedWebhooksForReference = jest.fn().mockResolvedValue([
        {
          id: 'queue-1',
          gateway: 'razorpay',
          event_id: 'evt_123',
          event_type: 'payment.authorized',
          payload: { payment: { id: 'pay_123' } }
        },
        {
          id: 'queue-2',
          gateway: 'razorpay',
          event_id: 'evt_124',
          event_type: 'payment.failed',
          payload: { payment: { id: 'pay_123' } }
        }
      ]);

      service.replayWebhook = jest.fn()
        .mockResolvedValueOnce({ success: true })
        .mockRejectedValueOnce(new Error('Processing error'));

      const result = await service.replayWebhooksForTransaction({
        gateway: 'razorpay',
        gatewayReference: 'pay_123',
        eventProcessor: jest.fn()
      });

      expect(result.replayed).toBe(2);
      expect(result.succeeded).toBe(1);
      expect(result.failed).toBe(1);
    });
  });

  describe('getStats', () => {
    it('should return statistics by status', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [
            {
              status: 'QUEUED',
              count: 5,
              retried: 2,
              avg_duration_seconds: 2.5
            },
            {
              status: 'PROCESSED',
              count: 18,
              retried: 0,
              avg_duration_seconds: 0.8
            }
          ]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const stats = await service.getStats();

      expect(stats.total).toBe(23);
      expect(stats.by_status.queued.count).toBe(5);
      expect(stats.by_status.queued.retried).toBe(2);
      expect(stats.by_status.processed.count).toBe(18);
    });
  });

  describe('cleanupExpiredWebhooks', () => {
    it('should delete expired webhooks', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [
            {
              id: 'queue-old-1',
              gateway: 'razorpay',
              event_id: 'evt_old_1',
              status: 'QUEUED'
            }
          ]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.cleanupExpiredWebhooks();

      expect(result.deleted).toBe(1);
      const query = mockClient.query.mock.calls[0][0];
      expect(query).toContain('expires_at < CURRENT_TIMESTAMP');
    });

    it('should track deletions by status', async () => {
      const mockClient = {
        query: jest.fn().mockResolvedValue({
          rows: [
            { id: 'queue-1', gateway: 'razorpay', event_id: 'evt_1', status: 'QUEUED' },
            { id: 'queue-2', gateway: 'stripe', event_id: 'evt_2', status: 'FAILED' }
          ]
        }),
        release: jest.fn()
      };
      mockPool.connect.mockResolvedValue(mockClient);

      const result = await service.cleanupExpiredWebhooks();

      expect(result.deleted).toBe(2);
      expect(result.by_status.QUEUED).toBe(1);
      expect(result.by_status.FAILED).toBe(1);
    });
  });
});
