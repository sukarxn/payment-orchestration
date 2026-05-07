const IdempotencyService = require('../../services/idempotency.service');
const { AppError } = require('../../errors');

describe('IdempotencyService', () => {
  let mockPool;
  let service;
  const validUUID = '123e4567-e89b-12d3-a456-426614174000';

  beforeEach(() => {
    mockPool = {
      query: jest.fn(),
    };
    service = new IdempotencyService(mockPool);
  });

  describe('constructor', () => {
    it('should throw error if pool is not provided', () => {
      expect(() => new IdempotencyService(null)).toThrow(
        'Database pool is required for IdempotencyService'
      );
    });

    it('should initialize with valid pool', () => {
      expect(service.pool).toBe(mockPool);
    });
  });

  describe('isValidIdempotencyKey', () => {
    it('should accept valid UUID v4', () => {
      expect(service.isValidIdempotencyKey(validUUID)).toBe(true);
    });

    it('should reject invalid formats', () => {
      expect(service.isValidIdempotencyKey('not-a-uuid')).toBe(false);
      expect(service.isValidIdempotencyKey('12345')).toBe(false);
      expect(service.isValidIdempotencyKey('')).toBe(false);
      expect(service.isValidIdempotencyKey(null)).toBe(false);
      expect(service.isValidIdempotencyKey(undefined)).toBe(false);
      expect(service.isValidIdempotencyKey(123)).toBe(false);
    });
  });

  describe('getIdempotencyState', () => {
    it('should return null if key not found', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      const result = await service.getIdempotencyState(validUUID);

      expect(result).toBeNull();
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('FROM idempotency_keys'),
        [validUUID]
      );
    });

    it('should return existing state if found', async () => {
      const mockRow = {
        key: validUUID,
        request_hash: 'hash123',
        status: 'PROCESSING',
        response_code: null,
        response_body: null,
        created_at: '2024-01-01T00:00:00Z',
        expires_at: '2024-01-02T00:00:00Z',
      };

      mockPool.query.mockResolvedValueOnce({ rows: [mockRow] });

      const result = await service.getIdempotencyState(validUUID);

      expect(result).toEqual({
        key: validUUID,
        requestHash: 'hash123',
        status: 'PROCESSING',
        responseCode: null,
        responseBody: null,
        createdAt: '2024-01-01T00:00:00Z',
        expiresAt: '2024-01-02T00:00:00Z',
      });
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.getIdempotencyState(validUUID)).rejects.toThrow(
        AppError
      );
    });
  });

  describe('acquireIdempotencyLock', () => {
    const requestData = { amount: 100, currency: 'USD' };

    it('should return true if lock acquired', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [{ key: validUUID }] });

      const result = await service.acquireIdempotencyLock(validUUID, requestData);

      expect(result).toBe(true);
      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('INSERT INTO idempotency_keys'),
        expect.arrayContaining([validUUID, 'PROCESSING'])
      );
    });

    it('should return false on race condition (no rows returned)', async () => {
      mockPool.query.mockResolvedValueOnce({ rows: [] });

      const result = await service.acquireIdempotencyLock(validUUID, requestData);

      expect(result).toBe(false);
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.acquireIdempotencyLock(validUUID, requestData)).rejects.toThrow(
        AppError
      );
    });

    it('should hash the request consistently', async () => {
      const request1 = { amount: 100, currency: 'USD' };
      const request2 = { amount: 100, currency: 'USD' };

      mockPool.query
        .mockResolvedValueOnce({ rows: [{ key: validUUID }] })
        .mockResolvedValueOnce({ rows: [{ key: validUUID }] });

      await service.acquireIdempotencyLock(validUUID, request1);
      await service.acquireIdempotencyLock(validUUID, request2);

      const firstCall = mockPool.query.mock.calls[0][1][1];
      const secondCall = mockPool.query.mock.calls[1][1][1];

      expect(firstCall).toBe(secondCall);
    });
  });

  describe('markCompleted', () => {
    it('should update key as COMPLETED with response', async () => {
      mockPool.query.mockResolvedValueOnce({});

      await service.markCompleted(validUUID, 200, { id: 'txn123' });

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE idempotency_keys'),
        expect.arrayContaining([
          'COMPLETED',
          200,
          { id: 'txn123' },
          validUUID,
        ])
      );
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(
        service.markCompleted(validUUID, 200, {})
      ).rejects.toThrow(AppError);
    });
  });

  describe('markFailed', () => {
    it('should update key as FAILED', async () => {
      mockPool.query.mockResolvedValueOnce({});

      await service.markFailed(validUUID);

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('UPDATE idempotency_keys'),
        expect.arrayContaining(['FAILED', validUUID])
      );
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.markFailed(validUUID)).rejects.toThrow(AppError);
    });
  });

  describe('processWithIdempotency', () => {
    const requestData = { amount: 100, currency: 'USD' };
    const mockProcessor = jest.fn();

    beforeEach(() => {
      mockProcessor.mockClear();
    });

    it('should reject invalid idempotency key', async () => {
      await expect(
        service.processWithIdempotency('invalid-key', requestData, mockProcessor)
      ).rejects.toThrow(AppError);

      expect(mockProcessor).not.toHaveBeenCalled();
    });

    describe('when key does not exist', () => {
      beforeEach(() => {
        mockPool.query
          .mockResolvedValueOnce({ rows: [] }) // getIdempotencyState: not found
          .mockResolvedValueOnce({ rows: [{ key: validUUID }] }) // acquireIdempotencyLock: success
          .mockResolvedValueOnce({}); // markCompleted
      });

      it('should process new request successfully', async () => {
        const result = {
          id: 'txn123',
          amount: 100,
          status: 'completed',
          statusCode: 200,
        };
        mockProcessor.mockResolvedValueOnce(result);

        const response = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        );

        expect(response).toEqual({
          isRetry: false,
          cached: false,
          responseCode: 200,
          result,
        });
        expect(mockProcessor).toHaveBeenCalledWith();
      });

      it('should use statusCode from result', async () => {
        const result = {
          id: 'txn123',
          statusCode: 201,
        };
        mockProcessor.mockResolvedValueOnce(result);

        const response = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        );

        expect(response.responseCode).toBe(201);
      });

      it('should default to 200 if no statusCode provided', async () => {
        const result = { id: 'txn123' };
        mockProcessor.mockResolvedValueOnce(result);

        const response = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        );

        expect(response.responseCode).toBe(200);
      });
    });

    describe('when key exists with PROCESSING status', () => {
      beforeEach(() => {
        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: 'hash123',
            status: 'PROCESSING',
            response_code: null,
            response_body: null,
            created_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-02T00:00:00Z',
          }],
        });
      });

      it('should return 409 conflict error', async () => {
        const error = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        ).catch(e => e);

        expect(error).toBeInstanceOf(AppError);
        expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
        expect(error.statusCode).toBe(409);
        expect(mockProcessor).not.toHaveBeenCalled();
      });
    });

    describe('when key exists with COMPLETED status', () => {
      beforeEach(() => {
        mockPool.query.mockResolvedValueOnce({
          rows: [{
            key: validUUID,
            request_hash: 'hash123',
            status: 'COMPLETED',
            response_code: 200,
            response_body: { id: 'txn123', amount: 100 },
            created_at: '2024-01-01T00:00:00Z',
            expires_at: '2024-01-02T00:00:00Z',
          }],
        });
      });

      it('should return cached response', async () => {
        const response = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        );

        expect(response).toEqual({
          isRetry: true,
          cached: true,
          responseCode: 200,
          result: { id: 'txn123', amount: 100 },
        });
        expect(mockProcessor).not.toHaveBeenCalled();
      });
    });

    describe('when key exists with FAILED status', () => {
      beforeEach(() => {
        mockPool.query
          .mockResolvedValueOnce({
            rows: [{
              key: validUUID,
              request_hash: 'hash123',
              status: 'FAILED',
              response_code: null,
              response_body: null,
              created_at: '2024-01-01T00:00:00Z',
              expires_at: '2024-01-02T00:00:00Z',
            }],
          }) // getIdempotencyState: found FAILED
          .mockResolvedValueOnce({ rows: [{ key: validUUID }] }) // acquireIdempotencyLock: success (retry)
          .mockResolvedValueOnce({}); // markCompleted
      });

      it('should allow retry and process again', async () => {
        const result = { id: 'txn456', amount: 100 };
        mockProcessor.mockResolvedValueOnce(result);

        const response = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        );

        expect(response).toEqual({
          isRetry: false,
          cached: false,
          responseCode: 200,
          result,
        });
        expect(mockProcessor).toHaveBeenCalledWith();
      });
    });

    describe('when processor throws error', () => {
      beforeEach(() => {
        mockPool.query
          .mockResolvedValueOnce({ rows: [] }) // getIdempotencyState: not found
          .mockResolvedValueOnce({ rows: [{ key: validUUID }] }) // acquireIdempotencyLock: success
          .mockResolvedValueOnce({}); // markFailed
      });

      it('should mark key as FAILED and propagate error', async () => {
        const processorError = new Error('Gateway error');
        mockProcessor.mockRejectedValueOnce(processorError);

        const error = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        ).catch(e => e);

        expect(error).toBe(processorError);
        expect(mockPool.query.mock.calls[2][1]).toContainEqual('FAILED');
      });
    });

    describe('race condition on lock acquisition', () => {
      beforeEach(() => {
        mockPool.query
          .mockResolvedValueOnce({ rows: [] }) // getIdempotencyState: not found
          .mockResolvedValueOnce({ rows: [] }); // acquireIdempotencyLock: failed (race condition)
      });

      it('should return 409 conflict error', async () => {
        const error = await service.processWithIdempotency(
          validUUID,
          requestData,
          mockProcessor
        ).catch(e => e);

        expect(error).toBeInstanceOf(AppError);
        expect(error.code).toBe('IDEMPOTENCY_CONFLICT');
        expect(error.statusCode).toBe(409);
        expect(mockProcessor).not.toHaveBeenCalled();
      });
    });
  });
});
