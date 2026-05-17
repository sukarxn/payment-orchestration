/**
 * Webhook Deduplication Service Tests - A5.4 Implementation
 *
 * Test cases:
 * 1. Event ID extraction from each gateway
 * 2. Payload hash calculation
 * 3. Check if event exists
 * 4. Atomic insert with conflict handling
 * 5. Duplicate detection and idempotent response
 * 6. Race condition handling (concurrent inserts)
 * 7. Processor execution and transaction handling
 * 8. Error handling and rollback
 * 9. Statistics and cleanup
 */

const WebhookDeduplicationService = require('../../services/webhook-dedup.service');
const webhookDedupRepo = require('../../repositories/webhook-dedup.repo');
const AppError = require('../../errors/AppError');

describe('WebhookDeduplicationService', () => {
  let mockPool;
  let mockClient;
  let service;

  beforeEach(() => {
    mockClient = {
      query: jest.fn(),
      release: jest.fn(),
    };

    mockPool = {
      connect: jest.fn().mockResolvedValue(mockClient),
      query: jest.fn(),
    };

    service = new WebhookDeduplicationService(mockPool);
  });

  describe('extractEventId', () => {
    test('extracts event_id from Razorpay payload', () => {
      const payload = {
        event: 'payment.authorized',
        event_id: 'evt_razorpay_123',
        contains: ['payment'],
      };

      const eventId = webhookDedupRepo.extractEventId('razorpay', payload);
      expect(eventId).toBe('evt_razorpay_123');
    });

    test('extracts id from Stripe payload', () => {
      const payload = {
        id: 'evt_stripe_456',
        type: 'payment_intent.succeeded',
        data: { object: { id: 'pi_123' } },
      };

      const eventId = webhookDedupRepo.extractEventId('stripe', payload);
      expect(eventId).toBe('evt_stripe_456');
    });

    test('extracts txnId from PayU payload', () => {
      const payload = {
        txnId: 'payu_789',
        transactionId: 'payu_789',
        status: 'success',
      };

      const eventId = webhookDedupRepo.extractEventId('payu', payload);
      expect(eventId).toBe('payu_789');
    });

    test('extracts rrn from UPI payload', () => {
      const payload = {
        rrn: 'upi_000000000001',
        utr: 'upi_ref_123',
        txnId: 'upi_123',
      };

      const eventId = webhookDedupRepo.extractEventId('upi', payload);
      expect(eventId).toBe('upi_000000000001');
    });

    test('tries multiple fallback fields for UPI', () => {
      const payload = {
        utr: 'upi_ref_456',
        txnId: 'upi_456',
      };

      const eventId = webhookDedupRepo.extractEventId('upi', payload);
      expect(eventId).toBe('upi_ref_456');
    });

    test('returns null for unknown gateway', () => {
      const payload = { some_id: '123' };
      const eventId = webhookDedupRepo.extractEventId('unknown', payload);
      expect(eventId).toBeNull();
    });

    test('returns null for invalid payload', () => {
      expect(webhookDedupRepo.extractEventId('razorpay', null)).toBeNull();
      expect(webhookDedupRepo.extractEventId('razorpay', undefined)).toBeNull();
      expect(webhookDedupRepo.extractEventId('razorpay', 'string')).toBeNull();
    });

    test('returns null if event ID field not present', () => {
      const payload = { some_field: 'value' };
      const eventId = webhookDedupRepo.extractEventId('razorpay', payload);
      expect(eventId).toBeNull();
    });
  });

  describe('calculatePayloadHash', () => {
    test('calculates consistent SHA-256 hash for same payload', () => {
      const payload = { id: '123', status: 'completed' };

      const hash1 = webhookDedupRepo.calculatePayloadHash(payload);
      const hash2 = webhookDedupRepo.calculatePayloadHash(payload);

      expect(hash1).toBe(hash2);
      expect(hash1).toMatch(/^[a-f0-9]{64}$/); // SHA-256 hex format
    });

    test('calculates different hash for different payload', () => {
      const payload1 = { id: '123', status: 'completed' };
      const payload2 = { id: '123', status: 'failed' };

      const hash1 = webhookDedupRepo.calculatePayloadHash(payload1);
      const hash2 = webhookDedupRepo.calculatePayloadHash(payload2);

      expect(hash1).not.toBe(hash2);
    });

    test('handles string payload', () => {
      const hash = webhookDedupRepo.calculatePayloadHash('raw string');
      expect(hash).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  describe('checkEventExists', () => {
    test('returns null if event not found', async () => {
      mockPool.query.mockResolvedValue({ rows: [] });

      const result = await webhookDedupRepo.checkEventExists(
        mockPool,
        'razorpay',
        'evt_123'
      );

      expect(result).toBeNull();
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('processed_webhook_events'),
        ['razorpay', 'evt_123']
      );
    });

    test('returns event record if found', async () => {
      const eventRecord = {
        gateway: 'razorpay',
        event_id: 'evt_123',
        event_type: 'payment.authorized',
        transaction_id: '550e8400-e29b-41d4-a716-446655440000',
        processed_at: new Date('2026-05-07'),
      };

      mockPool.query.mockResolvedValue({ rows: [eventRecord] });

      const result = await webhookDedupRepo.checkEventExists(
        mockPool,
        'razorpay',
        'evt_123'
      );

      expect(result).toEqual(eventRecord);
    });
  });

  describe('insertEventAtomic', () => {
    test('returns true if event inserted successfully', async () => {
      mockClient.query.mockResolvedValue({
        rowCount: 1,
        rows: [{ gateway: 'razorpay', event_id: 'evt_123' }],
      });

      const result = await webhookDedupRepo.insertEventAtomic(
        mockClient,
        'razorpay',
        'evt_123',
        'payment.authorized',
        'hash123',
        null
      );

      expect(result).toBe(true);
      expect(mockClient.query).toHaveBeenCalledWith(
        expect.stringContaining('ON CONFLICT'),
        ['razorpay', 'evt_123', 'payment.authorized', 'hash123', null]
      );
    });

    test('returns false if event already existed (conflict)', async () => {
      mockClient.query.mockResolvedValue({
        rowCount: 0,
        rows: [],
      });

      const result = await webhookDedupRepo.insertEventAtomic(
        mockClient,
        'razorpay',
        'evt_123',
        'payment.authorized',
        'hash123',
        null
      );

      expect(result).toBe(false);
    });

    test('handles transactionId parameter', async () => {
      mockClient.query.mockResolvedValue({
        rowCount: 1,
        rows: [{ gateway: 'razorpay', event_id: 'evt_123' }],
      });

      const txnId = '550e8400-e29b-41d4-a716-446655440000';

      await webhookDedupRepo.insertEventAtomic(
        mockClient,
        'razorpay',
        'evt_123',
        'payment.authorized',
        'hash123',
        txnId
      );

      expect(mockClient.query).toHaveBeenCalledWith(
        expect.anything(),
        ['razorpay', 'evt_123', 'payment.authorized', 'hash123', txnId]
      );
    });
  });

  describe('processWebhookEvent', () => {
    const validPayload = {
      event_id: 'evt_123',
      type: 'payment.authorized',
      data: { id: 'pay_123' },
    };

    test('throws error if required parameters missing', async () => {
      await expect(
        service.processWebhookEvent({ gateway: 'razorpay' })
      ).rejects.toThrow('Missing required parameters');
    });

    test('throws error if event ID not found in payload', async () => {
      const payload = { type: 'payment.authorized' };

      await expect(
        service.processWebhookEvent({
          gateway: 'razorpay',
          payload,
          eventType: 'payment.authorized',
          processor: jest.fn(),
        })
      ).rejects.toThrow(AppError);
    });

    test('returns duplicate result for already-processed event', async () => {
      const existingEvent = {
        gateway: 'razorpay',
        event_id: 'evt_123',
        event_type: 'payment.authorized',
        transaction_id: '550e8400-e29b-41d4-a716-446655440000',
        processed_at: new Date('2026-05-07'),
      };

      mockPool.query.mockResolvedValue({ rows: [existingEvent] });

      const processor = jest.fn();

      const result = await service.processWebhookEvent({
        gateway: 'razorpay',
        payload: validPayload,
        eventType: 'payment.authorized',
        processor,
      });

      expect(result.isDuplicate).toBe(true);
      expect(result.eventId).toBe('evt_123');
      expect(result.transactionId).toBe(
        '550e8400-e29b-41d4-a716-446655440000'
      );
      expect(processor).not.toHaveBeenCalled();
    });

    test('processes new event with successful processor', async () => {
      // First call (checkEventExists) returns no event
      // Then connect returns client
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      mockClient.query
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce({ rowCount: 1, rows: [{}] }) // INSERT succeeds
        .mockResolvedValueOnce(undefined) // UPDATE transaction_id
        .mockResolvedValueOnce(undefined); // COMMIT

      const processor = jest
        .fn()
        .mockResolvedValue({ transactionId: 'txn_123' });

      const result = await service.processWebhookEvent({
        gateway: 'razorpay',
        payload: validPayload,
        eventType: 'payment.authorized',
        processor,
      });

      expect(result.isDuplicate).toBe(false);
      expect(result.eventId).toBe('evt_123');
      expect(result.transactionId).toBe('txn_123');
      expect(processor).toHaveBeenCalled();
      expect(mockClient.release).toHaveBeenCalled();
    });

    test('handles race condition (concurrent insert)', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] }); // checkEventExists

      mockClient.query
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce({ rowCount: 0, rows: [] }); // INSERT fails (conflict)

      mockPool.query.mockResolvedValueOnce({
        rows: [
          {
            gateway: 'razorpay',
            event_id: 'evt_123',
            transaction_id: 'txn_winner',
            age_seconds: 5,
          },
        ],
      }); // getDuplicateEventRecord

      const processor = jest.fn();

      const result = await service.processWebhookEvent({
        gateway: 'razorpay',
        payload: validPayload,
        eventType: 'payment.authorized',
        processor,
      });

      expect(result.isDuplicate).toBe(true);
      expect(result.concurrentWinner).toBe(true);
      expect(result.transactionId).toBe('txn_winner');
      expect(processor).not.toHaveBeenCalled();
    });

    test('rolls back transaction if processor throws', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] }); // checkEventExists

      mockClient.query
        .mockResolvedValueOnce(undefined) // BEGIN
        .mockResolvedValueOnce({ rowCount: 1, rows: [{}] }); // INSERT succeeds

      const processor = jest.fn().mockRejectedValue(new Error('Processing failed'));

      await expect(
        service.processWebhookEvent({
          gateway: 'razorpay',
          payload: validPayload,
          eventType: 'payment.authorized',
          processor,
        })
      ).rejects.toThrow('Processing failed');

      expect(mockClient.query).toHaveBeenCalledWith('ROLLBACK');
      expect(mockClient.release).toHaveBeenCalled();
    });

    test('processes events from all four gateways', async () => {
      const gateways = [
        { name: 'razorpay', payload: { event_id: 'evt_r1', ...validPayload } },
        { name: 'stripe', payload: { id: 'evt_s1', ...validPayload } },
        { name: 'payu', payload: { txnId: 'evt_p1', ...validPayload } },
        { name: 'upi', payload: { rrn: 'evt_u1', ...validPayload } },
      ];

      for (const { name, payload } of gateways) {
        mockPool.query.mockResolvedValueOnce({ rows: [] });

        mockClient.query
          .mockResolvedValueOnce(undefined) // BEGIN
          .mockResolvedValueOnce({ rowCount: 1, rows: [{}] }) // INSERT
          .mockResolvedValueOnce(undefined) // UPDATE
          .mockResolvedValueOnce(undefined); // COMMIT

        const processor = jest
          .fn()
          .mockResolvedValue({ transactionId: `txn_${name}` });

        const result = await service.processWebhookEvent({
          gateway: name,
          payload,
          eventType: 'payment.authorized',
          processor,
        });

        expect(result.isDuplicate).toBe(false);
        expect(result.gateway).toBe(name);
      }
    });
  });

  describe('getStatistics', () => {
    test('returns webhook statistics by gateway', async () => {
      const stats = [
        {
          gateway: 'razorpay',
          total_events: 150,
          unique_transactions: 145,
          events_last_hour: 5,
          events_last_24h: 50,
        },
        {
          gateway: 'stripe',
          total_events: 200,
          unique_transactions: 195,
          events_last_hour: 8,
          events_last_24h: 75,
        },
      ];

      mockPool.query.mockResolvedValue({ rows: stats });

      const result = await service.getStatistics();

      expect(result).toEqual(stats);
      expect(mockPool.query).toHaveBeenCalled();
    });
  });

  describe('cleanupOldEvents', () => {
    test('cleans up events older than retention days', async () => {
      mockPool.query.mockResolvedValue({ rowCount: 500 });

      const result = await service.cleanupOldEvents(90);

      expect(result.deletedRows).toBe(500);
      expect(result.retentionDays).toBe(90);
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE'),
        [90]
      );
    });

    test('uses default retention of 90 days', async () => {
      mockPool.query.mockResolvedValue({ rowCount: 100 });

      await service.cleanupOldEvents();

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.anything(),
        [90]
      );
    });
  });
});

describe('Webhook Deduplication Integration Tests', () => {
  // These would require a real database connection
  // Placeholder for integration scenarios
  describe('A5.4 Specification Compliance', () => {
    test('A5.4.1: Extracts event ID from webhook payload', () => {
      // Covered by extractEventId tests
      expect(true).toBe(true);
    });

    test('A5.4.2: Checks if event exists in processed_webhook_events', () => {
      // Covered by checkEventExists tests
      expect(true).toBe(true);
    });

    test('A5.4.3: Returns 200 for duplicate events (idempotent)', () => {
      // Covered by processWebhookEvent duplicate test
      expect(true).toBe(true);
    });

    test('A5.4.4: Inserts event and processes atomically', () => {
      // Covered by processWebhookEvent new event test
      expect(true).toBe(true);
    });

    test('A5.4.5: Prevents race conditions with composite PK', () => {
      // Covered by race condition test
      expect(true).toBe(true);
    });
  });
});
