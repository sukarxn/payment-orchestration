const express = require('express');
const pool = require('../config/database');
const GatewayController = require('../controllers/gateway.controller');

const router = express.Router();

// Initialize controller
const gatewayController = new GatewayController(pool, null, null);

// Bind methods to preserve 'this' context
const listGateways = gatewayController.listGateways.bind(gatewayController);
const getGatewayHealth = gatewayController.getGatewayHealth.bind(gatewayController);
const getGatewayMetrics = gatewayController.getGatewayMetrics.bind(gatewayController);
const updateGatewayConfig = gatewayController.updateGatewayConfig.bind(gatewayController);

/**
 * 13. GET /api/v1/gateways
 * List all configured gateways
 */
router.get('/', listGateways);

/**
 * 14. GET /api/v1/gateways/{name}/health
 * Get gateway health status
 */
router.get('/:name/health', getGatewayHealth);

/**
 * 15. GET /api/v1/gateways/{name}/metrics
 * Get gateway performance metrics
 */
router.get('/:name/metrics', getGatewayMetrics);

/**
 * 16. PUT /api/v1/gateways/{name}/config
 * Update gateway configuration
 */
router.put('/:name/config', updateGatewayConfig);

module.exports = router;

