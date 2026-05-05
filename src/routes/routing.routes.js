const express = require('express');
const GatewayRouter = require('../services/routing.service');
const routingConfigRepository = require('../repositories/routing-config.repo');

const router = express.Router();

async function getConfigHandler(_req, res, next) {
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

async function putConfigHandler(req, res, next) {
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

router.get('/config', getConfigHandler);
router.put('/config', putConfigHandler);

module.exports = router;
module.exports.getConfigHandler = getConfigHandler;
module.exports.putConfigHandler = putConfigHandler;
