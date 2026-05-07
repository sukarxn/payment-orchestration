/**
 * Idempotency Cleanup Background Job
 *
 * This module sets up scheduled cleanup jobs for expired idempotency keys.
 * It uses node-cron to run cleanup at specified intervals.
 *
 * Usage:
 *   const cleanup = require('./jobs/idempotency-cleanup');
 *   cleanup.start(pool); // Start the scheduler
 *   cleanup.stop();      // Stop the scheduler
 *
 * Configuration:
 *   IDEMPOTENCY_CLEANUP_CRON - Cron expression (default: '0 * * * *' = every hour)
 *   IDEMPOTENCY_CLEANUP_ENABLED - Enable/disable cleanup (default: true)
 */

const logger = require('../utils/logger');
const IdempotencyCleanupService = require('../services/idempotency-cleanup.service');

let scheduler = null;
let cleanupService = null;

/**
 * Start the idempotency cleanup scheduler
 * @param {Pool} pool PostgreSQL connection pool
 * @param {object} options Configuration options
 * @param {string} options.cronExpression Cron schedule (default: '0 * * * *' = hourly)
 * @param {boolean} options.enabled Enable/disable (default: true)
 */
async function start(pool, options = {}) {
  const enabled = options.enabled !== false && process.env.IDEMPOTENCY_CLEANUP_ENABLED !== 'false';

  if (!enabled) {
    logger.info('Idempotency cleanup job is disabled');
    return;
  }

  try {
    // Lazy load cron library only if needed
    const cron = require('node-cron');

    if (scheduler) {
      logger.warn('Cleanup scheduler already running');
      return;
    }

    cleanupService = new IdempotencyCleanupService(pool);

    // Default to hourly cleanup (00:00 of every hour)
    const cronExpression = options.cronExpression || process.env.IDEMPOTENCY_CLEANUP_CRON || '0 * * * *';

    scheduler = cron.schedule(cronExpression, async () => {
      try {
        logger.debug('Starting scheduled idempotency cleanup');
        await cleanupService.cleanupExpired();
      } catch (error) {
        logger.error(
          { error: error.message },
          'Scheduled idempotency cleanup failed'
        );
      }
    });

    logger.info(
      { cronExpression },
      `Idempotency cleanup job started (schedule: ${cronExpression})`
    );
  } catch (error) {
    logger.error(
      { error: error.message },
      'Failed to start idempotency cleanup scheduler'
    );
    throw error;
  }
}

/**
 * Stop the idempotency cleanup scheduler
 */
function stop() {
  if (scheduler) {
    scheduler.stop();
    scheduler = null;
    logger.info('Idempotency cleanup job stopped');
  }
}

/**
 * Run cleanup immediately (for manual triggers)
 */
async function runNow(pool) {
  const service = new IdempotencyCleanupService(pool);
  return service.cleanupExpired();
}

/**
 * Get current cleanup statistics
 */
async function getStats(pool) {
  const service = new IdempotencyCleanupService(pool);
  return service.getCleanupStats();
}

module.exports = {
  start,
  stop,
  runNow,
  getStats,
};
