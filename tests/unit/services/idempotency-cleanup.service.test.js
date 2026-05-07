const IdempotencyCleanupService = require('../../services/idempotency-cleanup.service');
const { AppError } = require('../../errors');

describe('IdempotencyCleanupService', () => {
  let mockPool;
  let service;

  beforeEach(() => {
    mockPool = {
      query: jest.fn(),
    };
    service = new IdempotencyCleanupService(mockPool);
  });

  describe('constructor', () => {
    it('should throw error if pool not provided', () => {
      expect(() => new IdempotencyCleanupService(null)).toThrow(
        'Database pool is required for IdempotencyCleanupService'
      );
    });

    it('should initialize with valid pool', () => {
      expect(service.pool).toBe(mockPool);
    });
  });

  describe('cleanupExpired', () => {
    it('should delete expired keys and return count', async () => {
      const expiredKeys = [
        { key: 'key-1' },
        { key: 'key-2' },
        { key: 'key-3' },
      ];

      mockPool.query.mockResolvedValueOnce({
        rowCount: 3,
        rows: expiredKeys,
      });

      const result = await service.cleanupExpired();

      expect(result).toEqual({
        success: true,
        deletedCount: 3,
        durationMs: expect.any(Number),
        deletedKeys: ['key-1', 'key-2', 'key-3'],
      });

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('DELETE FROM idempotency_keys')
      );
    });

    it('should return 0 if no keys to delete', async () => {
      mockPool.query.mockResolvedValueOnce({
        rowCount: 0,
        rows: [],
      });

      const result = await service.cleanupExpired();

      expect(result).toEqual({
        success: true,
        deletedCount: 0,
        durationMs: expect.any(Number),
      });
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.cleanupExpired()).rejects.toThrow(AppError);
    });

    it('should include timing information', async () => {
      mockPool.query.mockResolvedValueOnce({ rowCount: 5, rows: [] });

      const result = await service.cleanupExpired();

      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(typeof result.durationMs).toBe('number');
    });
  });

  describe('getCleanupStats', () => {
    it('should return cleanup statistics', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{
          total_keys: 1000,
          processing_keys: 50,
          completed_keys: 900,
          failed_keys: 50,
          expired_keys: 200,
          eligible_for_cleanup: 150,
          size_mb: 5.25,
          age_seconds: 86400,
        }],
      });

      const stats = await service.getCleanupStats();

      expect(stats).toEqual({
        totalKeys: 1000,
        byStatus: {
          processing: 50,
          completed: 900,
          failed: 50,
        },
        expiredKeys: 200,
        eligibleForCleanup: 150,
        storageUsageMb: 5.25,
        ageSeconds: 86400,
      });
    });

    it('should handle null age_seconds', async () => {
      mockPool.query.mockResolvedValueOnce({
        rows: [{
          total_keys: 0,
          processing_keys: 0,
          completed_keys: 0,
          failed_keys: 0,
          expired_keys: 0,
          eligible_for_cleanup: 0,
          size_mb: 0,
          age_seconds: null,
        }],
      });

      const stats = await service.getCleanupStats();

      expect(stats.ageSeconds).toBe(0);
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.getCleanupStats()).rejects.toThrow(AppError);
    });
  });

  describe('aggressiveCleanup', () => {
    it('should delete aged non-COMPLETED keys', async () => {
      const keys = [
        { key: 'key-1', status: 'PROCESSING', expires_at: '2024-01-01' },
        { key: 'key-2', status: 'FAILED', expires_at: '2024-01-02' },
      ];

      mockPool.query.mockResolvedValueOnce({
        rowCount: 2,
        rows: keys,
      });

      const result = await service.aggressiveCleanup({ ageDaysThreshold: 7 });

      expect(result).toEqual({
        success: true,
        deletedCount: 2,
        durationMs: expect.any(Number),
        aggressive: false,
        ageDaysThreshold: 7,
        deletedKeys: keys,
      });

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining("'7 days'")
      );
    });

    it('should delete all non-COMPLETED keys when aggressive mode enabled', async () => {
      const keys = [
        { key: 'key-1', status: 'PROCESSING', expires_at: '2024-12-31' },
        { key: 'key-2', status: 'FAILED', expires_at: '2025-01-01' },
      ];

      mockPool.query.mockResolvedValueOnce({
        rowCount: 2,
        rows: keys,
      });

      const result = await service.aggressiveCleanup({ aggressive: true });

      expect(result).toEqual({
        success: true,
        deletedCount: 2,
        durationMs: expect.any(Number),
        aggressive: true,
        deletedKeys: keys,
      });

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining('status != \'COMPLETED\'')
      );
      expect(mockPool.query).not.toHaveBeenCalledWith(
        expect.stringContaining('created_at <')
      );
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.aggressiveCleanup()).rejects.toThrow(AppError);
    });

    it('should default to 1 day threshold', async () => {
      mockPool.query.mockResolvedValueOnce({ rowCount: 0, rows: [] });

      await service.aggressiveCleanup({});

      expect(mockPool.query).toHaveBeenCalledWith(
        expect.stringContaining("'1 days'")
      );
    });
  });

  describe('vacuum', () => {
    it('should vacuum and analyze the table', async () => {
      mockPool.query
        .mockResolvedValueOnce({}) // ANALYZE
        .mockResolvedValueOnce({}) // VACUUM
        ;

      const result = await service.vacuum();

      expect(result).toEqual({
        success: true,
        durationMs: expect.any(Number),
        message: 'Table vacuumed and analyzed',
      });

      expect(mockPool.query).toHaveBeenCalledTimes(2);
      expect(mockPool.query).toHaveBeenNthCalledWith(
        1,
        'ANALYZE idempotency_keys'
      );
      expect(mockPool.query).toHaveBeenNthCalledWith(
        2,
        'VACUUM idempotency_keys'
      );
    });

    it('should throw AppError on database error', async () => {
      mockPool.query.mockRejectedValueOnce(new Error('DB Error'));

      await expect(service.vacuum()).rejects.toThrow(AppError);
    });

    it('should include timing information', async () => {
      mockPool.query
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({});

      const result = await service.vacuum();

      expect(result.durationMs).toBeGreaterThanOrEqual(0);
      expect(typeof result.durationMs).toBe('number');
    });
  });

  describe('integration scenarios', () => {
    it('should handle cleanup workflow: stats → cleanup → vacuum', async () => {
      // Get stats
      mockPool.query.mockResolvedValueOnce({
        rows: [{
          total_keys: 1000,
          processing_keys: 50,
          completed_keys: 900,
          failed_keys: 50,
          expired_keys: 200,
          eligible_for_cleanup: 150,
          size_mb: 5.25,
          age_seconds: 86400,
        }],
      });

      const statsBefore = await service.getCleanupStats();
      expect(statsBefore.expiredKeys).toBe(200);

      // Cleanup
      mockPool.query.mockResolvedValueOnce({
        rowCount: 200,
        rows: Array(200).fill({ key: 'key' }),
      });

      const cleanupResult = await service.cleanupExpired();
      expect(cleanupResult.deletedCount).toBe(200);

      // Vacuum
      mockPool.query
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce({});

      const vacuumResult = await service.vacuum();
      expect(vacuumResult.success).toBe(true);
    });

    it('should handle large cleanup operations', async () => {
      const largeDeleteCount = 50000;
      mockPool.query.mockResolvedValueOnce({
        rowCount: largeDeleteCount,
        rows: Array(largeDeleteCount).fill({ key: 'key' }),
      });

      const result = await service.cleanupExpired();

      expect(result.deletedCount).toBe(largeDeleteCount);
      expect(result.success).toBe(true);
    });
  });
});
