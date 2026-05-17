const express = require('express');
const GatewayRouter = require('../services/routing.service');
const routingConfigRepository = require('../repositories/routing-config.repo');
const pool = require('../config/database');
const RoutingController = require('../controllers/routing.controller');
const validate = require('../middleware/validate');
const { routingConfigSchema } = require('../validation/gateway.schemas');
const logger = require('../utils/logger');

const router = express.Router();

// Initialize controller
const routingController = new RoutingController(pool, null);

// Bind methods to preserve 'this' context
const getRoutingConfig = routingController.getRoutingConfig.bind(routingController);
const updateRoutingConfig = routingController.updateRoutingConfig.bind(routingController);

/**
 * Legacy handler - preserved for backward compatibility
 */
async function getLegacyConfigHandler(req, res, next) {
  try {
    const config = await routingConfigRepository.getConfig();

    res.json(config || {
      config_key: routingConfigRepository.DEFAULT_CONFIG_KEY,
      weights: GatewayRouter.DEFAULT_WEIGHTS,
      thresholds: {
        gateways: GatewayRouter.DEFAULT_GATEWAYS,
      },
    });
  } catch (error) {
    next(error);
  }
}

async function putLegacyConfigHandler(req, res, next) {
  try {
    const weights = req.body?.weights;

    if (!weights || typeof weights !== 'object') {
      res.status(400).json({
        error: 'weights is required',
      });
      return;
    }

    const config = await routingConfigRepository.upsertConfig({
      configKey: req.body.configKey || routingConfigRepository.DEFAULT_CONFIG_KEY,
      weights,
      thresholds: req.body.thresholds || {},
    });

    res.json(config);
  } catch (error) {
    next(error);
  }
}

/**
 * 17. GET /api/v1/routing/config
 * Get current routing weights (A7.1 standard format)
 */
router.get('/', getRoutingConfig);
// Backward compatibility
router.get('/config', getLegacyConfigHandler);

/**
 * 18. PUT /api/v1/routing/config
 * Update routing weights (A7.1 standard format)
 */
router.put('/', validate(routingConfigSchema, 'body'), updateRoutingConfig);
// Backward compatibility
router.put('/config', putLegacyConfigHandler);

module.exports = router;
module.exports.getConfigHandler = getLegacyConfigHandler;
module.exports.putConfigHandler = putLegacyConfigHandler;
