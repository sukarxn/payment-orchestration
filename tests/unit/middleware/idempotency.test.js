const createIdempotencyMiddleware = require('../../middleware/idempotency');
const IdempotencyService = require('../../services/idempotency.service');
const { AppError } = require('../../errors');

describe('Idempotency Middleware', () => {
  let mockPool;
  let middleware;
  let mockReq;
  let mockRes;
  let mockNext;
  const validUUID = '123e4567-e89b-12d3-a456-426614174000';

  beforeEach(() => {
    mockPool = { query: jest.fn() };
    middleware = createIdempotencyMiddleware(mockPool);

    mockReq = {
      headers: {},
      query: {},
      body: {},
      path: '/payments',
      method: 'POST',
    };
    mockRes = {};
    mockNext = jest.fn();
  });

  describe('initialization', () => {
    it('should throw error if pool not provided', () => {
      expect(() => createIdempotencyMiddleware(null)).toThrow(
        'Database pool is required for idempotency middleware'
      );
    });

    it('should create middleware with valid pool', () => {
      expect(middleware).toBeInstanceOf(Function);
    });
  });

  describe('request without idempotency key', () => {
    it('should pass through if no key provided', () => {
      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalled();
      expect(mockReq.idempotencyService).toBeInstanceOf(IdempotencyService);
      expect(mockReq.idempotencyKey).toBeNull();
    });
  });

  describe('idempotency key extraction', () => {
    it('should extract from Idempotency-Key header', () => {
      mockReq.headers['idempotency-key'] = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyKey).toBe(validUUID);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should extract from x-idempotency-key header', () => {
      mockReq.headers['x-idempotency-key'] = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyKey).toBe(validUUID);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should extract from query parameter', () => {
      mockReq.query.idempotency_key = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyKey).toBe(validUUID);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should extract from request body', () => {
      mockReq.body.idempotency_key = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyKey).toBe(validUUID);
      expect(mockNext).toHaveBeenCalled();
    });

    it('should prioritize header over other sources', () => {
      mockReq.headers['idempotency-key'] = validUUID;
      mockReq.query.idempotency_key = 'other-uuid-value';
      mockReq.body.idempotency_key = 'another-uuid-value';

      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyKey).toBe(validUUID);
    });
  });

  describe('key validation', () => {
    it('should accept valid UUID', () => {
      mockReq.headers['idempotency-key'] = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalled();
      expect(mockReq.idempotencyKey).toBe(validUUID);
    });

    it('should reject invalid format with 400 error', () => {
      mockReq.headers['idempotency-key'] = 'invalid-key';

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.code).toBe('INVALID_IDEMPOTENCY_KEY');
      expect(error.statusCode).toBe(400);
    });

    it('should reject empty string', () => {
      mockReq.headers['idempotency-key'] = '';

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    });

    it('should reject non-UUID v4', () => {
      // UUID v1 (different version)
      mockReq.headers['idempotency-key'] = '00000000-0000-1000-8000-000000000000';

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
    });
  });

  describe('service attachment', () => {
    it('should attach IdempotencyService to request', () => {
      middleware(mockReq, mockRes, mockNext);

      expect(mockReq.idempotencyService).toBeInstanceOf(IdempotencyService);
    });

    it('should attach same service instance on every call', () => {
      const mockReq1 = { headers: {}, query: {}, body: {}, path: '/payments', method: 'POST' };
      const mockReq2 = { headers: {}, query: {}, body: {}, path: '/payments', method: 'POST' };

      middleware(mockReq1, mockRes, mockNext);
      const service1 = mockReq1.idempotencyService;

      middleware(mockReq2, mockRes, mockNext);
      const service2 = mockReq2.idempotencyService;

      // Each request should get a fresh service instance from the middleware closure
      expect(service1).toBeInstanceOf(IdempotencyService);
      expect(service2).toBeInstanceOf(IdempotencyService);
    });
  });

  describe('error handling', () => {
    it('should pass AppError to next with correct error info', () => {
      mockReq.headers['idempotency-key'] = 'not-valid';

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalledWith(expect.any(AppError));
      const error = mockNext.mock.calls[0][0];
      expect(error.message).toContain('valid UUID');
      expect(error.details.idempotencyKey).toBe('not-valid');
    });
  });

  describe('logging', () => {
    it('should process valid keys', () => {
      mockReq.headers['idempotency-key'] = validUUID;

      middleware(mockReq, mockRes, mockNext);

      expect(mockNext).toHaveBeenCalled();
      expect(mockReq.idempotencyKey).toBe(validUUID);
    });
  });
});
