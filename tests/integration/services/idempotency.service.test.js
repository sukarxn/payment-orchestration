const IdempotencyService = require('../../services/idempotency.service');
const { AppError } = require('../../errors');

describe('IdempotencyService Integration', () => {
  let mockPool;
  let service;
  const validUUID = '123e4567-e89b-12d3-a456-426614174000';
  const paymentRequest = {
    amount: 10000,
    currency: 'INR',
    payment_method: 'card',
    card: {
      number: '4111111111111111',
      expiry: '12/25',
      cvv: '123',
    },
  };

  beforeEach(() => {
    mockPool = {
      query: jest.fn(),
    };
    service = new IdempotencyService(mockPool);
  });

  describe('Complete A4.1 Workflow', () => {
    describe('Scenario 1: Normal successful payment', () => {
      it('should process payment, cache response, and return result', async () => {
        // Step 1: Key doesn't exist
        mockPool.query.mockResolvedValueOnce({ rows: [] });

        // Step 2: Lock acquired successfully
        mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });

        // Step 4: Cache response
        mockPool.query.mockResolvedValueOnce({});

        const mockGatewayCharge = jest.fn().mockResolvedValueOnce({
          id: 'txn_abc123',
          amount: 10000,
          status: 'completed',
          reference_id: 'gateway_ref_123',
          statusCode: 200,
        });

        const result = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        );

        expect(result).toEqual({
          isRetry: false,
          cached: false,
          responseCode: 200,
          result: {
            id: 'txn_abc123',
            amount: 10000,
            status: 'completed',
            reference_id: 'gateway_ref_123',
            statusCode: 200,
          },
        });

        expect(mockGatewayCharge).toHaveBeenCalledTimes(1);
        expect(mockPool.query).toHaveBeenCalledTimes(3);
      });
    });

    describe('Scenario 2: Duplicate request arrives (request already processing)', () => {
      it('should return 409 Conflict without retrying', async () => {
        // Key exists with PROCESSING status
        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: '4a1d10e8b7e1c59f07e8f0a5a9b3c8f2d6e4f1a3',
            status: 'PROCESSING',
            response_code: null,
            response_body: null,
            created_at: '2024-01-01T12:00:00Z',
            expires_at: '2024-01-02T12:00:00Z',
          }],
        });

        const mockGatewayCharge = jest.fn();

        const error = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        ).catch(e => e);

        expect(error).toBeInstanceOf(AppError);
        expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
        expect(error.statusCode).toBe(409);
        expect(error.message).toContain('already in progress');

        expect(mockGatewayCharge).not.toHaveBeenCalled();
        expect(mockPool.query).toHaveBeenCalledTimes(1);
      });
    });

    describe('Scenario 3: Duplicate request arrives (request already completed)', () => {
      it('should return cached response without recharging', async () => {
        const cachedResponse = {
          id: 'txn_cached123',
          amount: 10000,
          status: 'completed',
          reference_id: 'gateway_ref_cached',
        };

        // Key exists with COMPLETED status
        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: '4a1d10e8b7e1c59f07e8f0a5a9b3c8f2d6e4f1a3',
            status: 'COMPLETED',
            response_code: 200,
            response_body: cachedResponse,
            created_at: '2024-01-01T10:00:00Z',
            expires_at: '2024-01-02T10:00:00Z',
          }],
        });

        const mockGatewayCharge = jest.fn();

        const result = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        );

        expect(result).toEqual({
          isRetry: true,
          cached: true,
          responseCode: 200,
          result: cachedResponse,
        });

        expect(mockGatewayCharge).not.toHaveBeenCalled();
        expect(mockPool.query).toHaveBeenCalledTimes(1);
      });
    });

    describe('Scenario 4: Failed payment with same key (allow retry)', () => {
      it('should allow retry after initial failure', async () => {
        // First call: Key exists with FAILED status
        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: '4a1d10e8b7e1c59f07e8f0a5a9b3c8f2d6e4f1a3',
            status: 'FAILED',
            response_code: null,
            response_body: null,
            created_at: '2024-01-01T08:00:00Z',
            expires_at: '2024-01-02T08:00:00Z',
          }],
        });

        // Retry: Lock acquired for retry attempt
        mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });

        // Mark completed on retry success
        mockPool.query.mockResolvedValueOnce({});

        const mockGatewayCharge = jest.fn().mockResolvedValueOnce({
          id: 'txn_retry_success',
          amount: 10000,
          status: 'completed',
          statusCode: 200,
        });

        const result = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        );

        expect(result).toEqual({
          isRetry: false,
          cached: false,
          responseCode: 200,
          result: {
            id: 'txn_retry_success',
            amount: 10000,
            status: 'completed',
            statusCode: 200,
          },
        });

        expect(mockGatewayCharge).toHaveBeenCalledTimes(1);
      });
    });

    describe('Scenario 5: Payment processing fails (mark as FAILED)', () => {
      it('should mark key as FAILED and propagate error', async () => {
        // Step 1: Key doesn't exist
        mockPool.query.mockResolvedValueOnce({ rows: [] });

        // Step 2: Lock acquired
        mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });

        // Step 5: Mark as FAILED
        mockPool.query.mockResolvedValueOnce({});

        const gatewayError = new AppError(
          'GATEWAY_ERROR',
          'Card declined',
          402,
          { code: 'card_declined' }
        );
        const mockGatewayCharge = jest.fn().mockRejectedValueOnce(gatewayError);

        const error = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        ).catch(e => e);

        expect(error).toBe(gatewayError);
        expect(mockGatewayCharge).toHaveBeenCalledTimes(1);

        // Verify FAILED status was set
        const updateCall = mockPool.query.mock.calls[2];
        expect(updateCall[1]).toContain('FAILED');
      });
    });

    describe('Scenario 6: Race condition on lock acquisition', () => {
      it('should return 409 when lock acquisition fails', async () => {
        // Step 1: Key doesn't exist
        mockPool.query.mockResolvedValueOnce({ rows: [] });

        // Step 2: Lock acquisition fails (race condition)
        mockPool.query.mockResolvedValueOnce({ rows: [] });

        const mockGatewayCharge = jest.fn();

        const error = await service.processWithIdempotency(
          validUUID,
          paymentRequest,
          mockGatewayCharge
        ).catch(e => e);

        expect(error).toBeInstanceOf(AppError);
        expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
        expect(error.statusCode).toBe(409);
        expect(error.message).toContain('race condition');

        expect(mockGatewayCharge).not.toHaveBeenCalled();
      });
    });

    describe('Scenario 7: Request hash mismatch (different request, same key)', () => {
      it('should still serve cached response (per A4.1)', async () => {
        const cachedResponse = {
          id: 'txn_original',
          amount: 10000,
          status: 'completed',
        };

        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: 'original_hash',
            status: 'COMPLETED',
            response_code: 200,
            response_body: cachedResponse,
            created_at: '2024-01-01T10:00:00Z',
            expires_at: '2024-01-02T10:00:00Z',
          }],
        });

        const differentRequest = {
          ...paymentRequest,
          amount: 20000, // Different amount
        };

        const mockGatewayCharge = jest.fn();

        const result = await service.processWithIdempotency(
          validUUID,
          differentRequest,
          mockGatewayCharge
        );

        // Per A4.1, idempotency is based on key, not request content
        expect(result.cached).toBe(true);
        expect(result.result).toBe(cachedResponse);
        expect(mockGatewayCharge).not.toHaveBeenCalled();
      });
    });
  });

  describe('Edge Cases', () => {
    it('should handle null response body gracefully', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });
      mockPool.query.mockResolvedValueOnce({});

      const mockGatewayCharge = jest.fn().mockResolvedValueOnce({
        statusCode: 201,
      });

      const result = await service.processWithIdempotency(
        validUUID,
        paymentRequest,
        mockGatewayCharge
      );

      expect(result.responseCode).toBe(201);
      expect(result.result).toEqual({ statusCode: 201 });
    });

    it('should handle error during mark completion', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });
      mockPool.query.mockRejectedValueOnce(new Error('Cache write failed'));

      const mockGatewayCharge = jest.fn().mockResolvedValueOnce({
        id: 'txn123',
        statusCode: 200,
      });

      const error = await service.processWithIdempotency(
        validUUID,
        paymentRequest,
        mockGatewayCharge
      ).catch(e => e);

      expect(error).toBeInstanceOf(AppError);
      expect(error.code).toBe('IDEMPOTENCY_UPDATE_ERROR');
    });

    it('should handle error during mark failed', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });
      mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });
      mockPool.query.mockRejectedValueOnce(new Error('Mark failed error'));

      const mockGatewayCharge = jest.fn().mockRejectedValueOnce(
        new Error('Processor error')
      );

      const error = await service.processWithIdempotency(
        validUUID,
        paymentRequest,
        mockGatewayCharge
      ).catch(e => e);

      expect(error.message).toBe('Processor error');
    });
  });
});
