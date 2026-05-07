const logger = require('../utils/logger');
const { AppError } = require('../errors');

/**
 * IdempotencyCleanupService handles cleanup of expired idempotency keys.
 * This service should be run as a background job (e.g., via node-cron).
 *
 * Expired keys are safe to delete after 24 hours. Cleanup helps maintain
 * database performance and reduces storage overhead.
 *
 * Per A4.2 specification:
 * DELETE FROM idempotency_keys WHERE expires_at < NOW();
 */
class IdempotencyCleanupService {
  constructor(pool) {
    if (!pool) {
      throw new Error('Database pool is required for IdempotencyCleanupService');
    }
    this.pool = pool;
  }

  /**
   * Delete expired idempotency keys
   * Only deletes keys where expires_at < NOW()
   * Non-COMPLETED keys are prioritized for deletion (per index strategy)
   *
   * @returns {object} Cleanup results with count of deleted keys
   * @throws {AppError} On database errors
   */
  async cleanupExpired() {
    const query = `
      DELETE FROM idempotency_keys
      WHERE expires_at < NOW()
      RETURNING key
    `;

    try {
      const startTime = Date.now();
      const result = await this.pool.query(query);
      const duration = Date.now() - startTime;

      const deletedCount = result.rowCount;
      const deletedKeys = result.rows.map(row => row.key);

      logger.info(
        {
          deletedCount,
          durationMs: duration,
          action: 'IDEMPOTENCY_CLEANUP',
        },
        `Deleted ${deletedCount} expired idempotency keys in ${duration}ms`
      );

      return {
        success: true,
        deletedCount,
        durationMs: duration,
        deletedKeys: deletedCount > 0 ? deletedKeys : undefined,
      };
    } catch (error) {
      logger.error(
        { error: error.message, code: error.code },
        'Error during idempotency cleanup'
      );

      throw new AppError(
        'IDEMPOTENCY_CLEANUP_ERROR',
        'Failed to clean up expired idempotency keys',
        500,
        { error: error.message }
      );
    }
  }

  /**
   * Get cleanup statistics
   * Returns metrics about idempotency key storage
   *
   * @returns {object} Statistics about current key storage
   */
  async getCleanupStats() {
    const statsQuery = `
      SELECT
        COUNT(*) as total_keys,
        COUNT(*) FILTER (WHERE status = 'PROCESSING') as processing_keys,
        COUNT(*) FILTER (WHERE status = 'COMPLETED') as completed_keys,
        COUNT(*) FILTER (WHERE status = 'FAILED') as failed_keys,
        COUNT(*) FILTER (WHERE expires_at < NOW()) as expired_keys,
        COUNT(*) FILTER (WHERE expires_at < NOW() AND status != 'COMPLETED') as eligible_for_cleanup,
        ROUND(pg_total_relation_size('idempotency_keys') / 1024 / 1024::numeric, 2) as size_mb,
        (
          SELECT EXTRACT(EPOCH FROM (MAX(expires_at) - MIN(created_at)))
          FROM idempotency_keys
        ) as age_seconds
      FROM idempotency_keys
    `;

    try {
      const result = await this.pool.query(statsQuery);
      const stats = result.rows[0];

      return {
        totalKeys: parseInt(stats.total_keys, 10),
        byStatus: {
          processing: parseInt(stats.processing_keys, 10),
          completed: parseInt(stats.completed_keys, 10),
          failed: parseInt(stats.failed_keys, 10),
        },
        expiredKeys: parseInt(stats.expired_keys, 10),
        eligibleForCleanup: parseInt(stats.eligible_for_cleanup, 10),
        storageUsageMb: parseFloat(stats.size_mb),
        ageSeconds: stats.age_seconds ? Math.round(stats.age_seconds) : 0,
      };
    } catch (error) {
      logger.error(
        { error: error.message },
        'Error getting idempotency cleanup stats'
      );

      throw new AppError(
        'IDEMPOTENCY_STATS_ERROR',
        'Failed to retrieve idempotency statistics',
        500,
        { error: error.message }
      );
    }
  }

  /**
   * Aggressive cleanup for non-COMPLETED keys
   * Removes all non-COMPLETED keys that are expired
   * Useful for recovering storage after incidents
   *
   * @param {object} options Configuration
   * @param {boolean} options.aggressive Delete non-COMPLETED keys even if not expired
   * @param {number} options.ageDaysThreshold Age threshold in days (default: 24 hours = 1 day)
   * @returns {object} Cleanup results
   */
  async aggressiveCleanup(options = {}) {
    const { aggressive = false, ageDaysThreshold = 1 } = options;

    let query;
    if (aggressive) {
      // Remove all non-COMPLETED keys
      query = `
        DELETE FROM idempotency_keys
        WHERE status != 'COMPLETED'
        RETURNING key, status, expires_at
      `;
      logger.warn(
        { action: 'AGGRESSIVE_IDEMPOTENCY_CLEANUP' },
        'Running aggressive idempotency cleanup - deleting all non-COMPLETED keys'
      );
    } else {
      // Remove non-COMPLETED keys that are older than threshold
      query = `
        DELETE FROM idempotency_keys
        WHERE status != 'COMPLETED'
        AND created_at < NOW() - INTERVAL '${ageDaysThreshold} days'
        RETURNING key, status, expires_at
      `;
      logger.info(
        { ageDaysThreshold, action: 'AGGRESSIVE_IDEMPOTENCY_CLEANUP' },
        `Running aggressive cleanup on non-COMPLETED keys older than ${ageDaysThreshold} days`
      );
    }

    try {
      const startTime = Date.now();
      const result = await this.pool.query(query);
      const duration = Date.now() - startTime;

      logger.info(
        {
          deletedCount: result.rowCount,
          durationMs: duration,
          aggressive,
          ageDaysThreshold,
        },
        `Aggressive cleanup deleted ${result.rowCount} keys`
      );

      return {
        success: true,
        deletedCount: result.rowCount,
        durationMs: duration,
        aggressive,
        deletedKeys: result.rows,
      };
    } catch (error) {
      logger.error(
        { error: error.message, aggressive },
        'Error during aggressive idempotency cleanup'
      );

      throw new AppError(
        'IDEMPOTENCY_CLEANUP_ERROR',
        'Failed to perform aggressive cleanup',
        500,
        { error: error.message }
      );
    }
  }

  /**
   * Vacuum and analyze the idempotency_keys table
   * Should be run after aggressive cleanup to reclaim disk space
   *
   * @returns {object} Vacuum results
   */
  async vacuum() {
    try {
      const startTime = Date.now();

      // First, analyze to get fresh statistics
      await this.pool.query('ANALYZE idempotency_keys');

      // Then vacuum to reclaim space (VACUUM without FULL for online operation)
      // Note: VACUUM FULL would lock the table, so we use regular VACUUM
      await this.pool.query('VACUUM idempotency_keys');

      const duration = Date.now() - startTime;

      logger.info(
        { durationMs: duration },
        `Vacuumed idempotency_keys table in ${duration}ms`
      );

      return {
        success: true,
        durationMs: duration,
        message: 'Table vacuumed and analyzed',
      };
    } catch (error) {
      logger.error(
        { error: error.message },
        'Error during idempotency table vacuum'
      );

      throw new AppError(
        'IDEMPOTENCY_VACUUM_ERROR',
        'Failed to vacuum idempotency_keys table',
        500,
        { error: error.message }
      );
    }
  }
}

module.exports = IdempotencyCleanupService;
