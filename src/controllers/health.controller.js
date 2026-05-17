const logger = require('../utils/logger');

/**
 * Health Controller
 * System health check endpoint
 */
class HealthController {
  constructor(pool) {
    this.pool = pool;
  }

  /**
   * GET /api/v1/health
   * System health check endpoint
   */
  async healthCheck(req, res, next) {
    try {
      const requestId = req.id;

      // Check database connectivity
      const dbResult = await this.pool.query('SELECT NOW()');
      const dbHealthy = dbResult.rows.length > 0;

      const health = {
        status: dbHealthy ? 'UP' : 'DOWN',
        timestamp: new Date().toISOString(),
        services: {
          database: dbHealthy ? 'UP' : 'DOWN',
        },
      };

      const statusCode = dbHealthy ? 200 : 503;

      res.status(statusCode).json({
        success: true,
        data: health,
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Health check failed'
      );

      res.status(503).json({
        success: true,
        data: {
          status: 'DOWN',
          timestamp: new Date().toISOString(),
          services: {
            database: 'DOWN',
          },
        },
        requestId: req.id,
      });
    }
  }
}

module.exports = HealthController;
