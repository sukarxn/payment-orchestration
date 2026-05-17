const { AppError } = require('../errors');
const logger = require('../utils/logger');

/**
 * Gateway Controller
 * Handles gateway management and monitoring endpoints
 */
class GatewayController {
  constructor(pool, gatewayManager, gatewayHealthService) {
    this.pool = pool;
    this.gatewayManager = gatewayManager;
    this.gatewayHealthService = gatewayHealthService;
  }

  /**
   * GET /api/v1/gateways
   * List all configured gateways
   */
  async listGateways(req, res, next) {
    try {
      const requestId = req.id;

      const result = await this.pool.query(
        `SELECT name, enabled, config, created_at, updated_at
         FROM gateway_config
         ORDER BY name ASC`
      );

      const gateways = result.rows.map((row) => ({
        name: row.name,
        enabled: row.enabled,
        config: JSON.parse(row.config || '{}'),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));

      res.json({
        success: true,
        data: {
          gateways,
          total: gateways.length,
        },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Failed to list gateways'
      );
      next(
        new AppError(
          'GATEWAY_LIST_FAILED',
          'Failed to list gateways',
          500
        )
      );
    }
  }

  /**
   * GET /api/v1/gateways/{name}/health
   * Get gateway health status
   */
  async getGatewayHealth(req, res, next) {
    try {
      const { name } = req.params;
      const requestId = req.id;

      // Validate gateway exists
      const result = await this.pool.query(
        `SELECT name, enabled FROM gateway_config WHERE name = $1`,
        [name]
      );

      if (result.rows.length === 0) {
        throw new AppError(
          'GATEWAY_NOT_FOUND',
          `Gateway ${name} not found`,
          404
        );
      }

      // Get health metrics
      const metricsResult = await this.pool.query(
        `SELECT status, last_checked, response_time_ms, error_rate
         FROM gateway_health_metrics
         WHERE gateway_name = $1
         ORDER BY last_checked DESC
         LIMIT 1`,
        [name]
      );

      const health = metricsResult.rows.length > 0 ? metricsResult.rows[0] : null;

      res.json({
        success: true,
        data: {
          gateway: name,
          status: health?.status || 'UNKNOWN',
          isHealthy: health?.status === 'UP',
          lastChecked: health?.last_checked,
          metrics: {
            responseTimeMs: health?.response_time_ms,
            errorRate: health?.error_rate,
          },
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'HEALTH_CHECK_FAILED',
            'Failed to get gateway health',
            500
          )
        );
      }
    }
  }

  /**
   * GET /api/v1/gateways/{name}/metrics
   * Get gateway performance metrics
   */
  async getGatewayMetrics(req, res, next) {
    try {
      const { name } = req.params;
      const requestId = req.id;

      // Validate gateway exists
      const result = await this.pool.query(
        `SELECT name FROM gateway_config WHERE name = $1`,
        [name]
      );

      if (result.rows.length === 0) {
        throw new AppError(
          'GATEWAY_NOT_FOUND',
          `Gateway ${name} not found`,
          404
        );
      }

      // Get metrics from last 24 hours
      const metricsResult = await this.pool.query(
        `SELECT 
          gateway_name,
          COUNT(*) as total_transactions,
          SUM(CASE WHEN status = 'UP' THEN 1 ELSE 0 END) as successful,
          AVG(response_time_ms) as avg_response_time,
          MAX(response_time_ms) as max_response_time,
          MIN(response_time_ms) as min_response_time,
          error_rate
         FROM gateway_health_metrics
         WHERE gateway_name = $1 AND last_checked >= NOW() - INTERVAL '24 hours'
         GROUP BY gateway_name, error_rate`,
        [name]
      );

      const metrics = metricsResult.rows.length > 0 ? metricsResult.rows[0] : null;

      res.json({
        success: true,
        data: {
          gateway: name,
          period: 'last_24_hours',
          metrics: {
            totalTransactions: metrics?.total_transactions || 0,
            successful: metrics?.successful || 0,
            avgResponseTimeMs: Math.round(metrics?.avg_response_time || 0),
            maxResponseTimeMs: metrics?.max_response_time || 0,
            minResponseTimeMs: metrics?.min_response_time || 0,
            errorRate: metrics?.error_rate || 0,
          },
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        next(
          new AppError(
            'METRICS_RETRIEVAL_FAILED',
            'Failed to get gateway metrics',
            500
          )
        );
      }
    }
  }

  /**
   * PUT /api/v1/gateways/{name}/config
   * Update gateway configuration
   */
  async updateGatewayConfig(req, res, next) {
    try {
      const { name } = req.params;
      const { config, enabled, priority } = req.body;
      const requestId = req.id;

      logger.info(
        { gateway: name, enabled, requestId },
        'Updating gateway config'
      );

      // Validate gateway exists
      const result = await this.pool.query(
        `SELECT name FROM gateway_config WHERE name = $1`,
        [name]
      );

      if (result.rows.length === 0) {
        throw new AppError(
          'GATEWAY_NOT_FOUND',
          `Gateway ${name} not found`,
          404
        );
      }

      // Update configuration
      const updateResult = await this.pool.query(
        `UPDATE gateway_config 
         SET config = $1, enabled = $2, updated_at = NOW()
         WHERE name = $3
         RETURNING name, enabled, config, updated_at`,
        [
          JSON.stringify(config || {}),
          enabled !== undefined ? enabled : true,
          name,
        ]
      );

      const updated = updateResult.rows[0];

      logger.info(
        { gateway: name, requestId },
        'Gateway config updated'
      );

      res.json({
        success: true,
        data: {
          name: updated.name,
          enabled: updated.enabled,
          config: JSON.parse(updated.config),
          updatedAt: updated.updated_at,
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        logger.error(
          { error: error.message, requestId: req.id },
          'Failed to update gateway config'
        );
        next(
          new AppError(
            'CONFIG_UPDATE_FAILED',
            'Failed to update gateway configuration',
            500
          )
        );
      }
    }
  }
}

module.exports = GatewayController;
