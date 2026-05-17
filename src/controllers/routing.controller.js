const { AppError } = require('../errors');
const logger = require('../utils/logger');

/**
 * Routing Controller
 * Handles routing configuration management
 */
class RoutingController {
  constructor(pool, routingService) {
    this.pool = pool;
    this.routingService = routingService;
  }

  /**
   * GET /api/v1/routing/config
   * Get current routing weights
   */
  async getRoutingConfig(req, res, next) {
    try {
      const requestId = req.id;

      const result = await this.pool.query(
        `SELECT gateway_name, weight, active, created_at, updated_at
         FROM routing_config
         WHERE active = true
         ORDER BY weight DESC`
      );

      const routes = result.rows.map((row) => ({
        gateway: row.gateway_name,
        weight: row.weight,
        active: row.active,
        updatedAt: row.updated_at,
      }));

      // Calculate total weight for percentage
      const totalWeight = routes.reduce((sum, r) => sum + r.weight, 0);

      res.json({
        success: true,
        data: {
          routes: routes.map((r) => ({
            ...r,
            percentage: totalWeight > 0 ? ((r.weight / totalWeight) * 100).toFixed(2) : 0,
          })),
          totalWeight,
        },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Failed to get routing config'
      );
      next(
        new AppError(
          'ROUTING_CONFIG_FAILED',
          'Failed to retrieve routing configuration',
          500
        )
      );
    }
  }

  /**
   * PUT /api/v1/routing/config
   * Update routing weights
   */
  async updateRoutingConfig(req, res, next) {
    try {
      const { routes } = req.body;
      const requestId = req.id;

      logger.info(
        { routes, requestId },
        'Updating routing config'
      );

      // Validate routes
      const totalWeight = routes.reduce((sum, r) => sum + r.weight, 0);
      if (totalWeight === 0) {
        throw new AppError(
          'INVALID_ROUTING_CONFIG',
          'Total weight must be greater than 0',
          400
        );
      }

      // Update in database
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');

        // Deactivate old routes
        await client.query(
          `UPDATE routing_config SET active = false WHERE active = true`
        );

        // Insert new routes
        for (const route of routes) {
          await client.query(
            `INSERT INTO routing_config (gateway_name, weight, active, created_at, updated_at)
             VALUES ($1, $2, $3, NOW(), NOW())`,
            [route.gateway, route.weight, true]
          );
        }

        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      } finally {
        client.release();
      }

      logger.info(
        { routes, requestId },
        'Routing config updated'
      );

      res.json({
        success: true,
        data: {
          routes: routes.map((r) => ({
            gateway: r.gateway,
            weight: r.weight,
            percentage: ((r.weight / totalWeight) * 100).toFixed(2),
          })),
          totalWeight,
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        logger.error(
          { error: error.message, requestId: req.id },
          'Failed to update routing config'
        );
        next(
          new AppError(
            'ROUTING_UPDATE_FAILED',
            'Failed to update routing configuration',
            500
          )
        );
      }
    }
  }
}

module.exports = RoutingController;
