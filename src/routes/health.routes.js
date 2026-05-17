const express = require('express');
const pool = require('../config/database');
const HealthController = require('../controllers/health.controller');

const router = express.Router();

// Initialize controller
const healthController = new HealthController(pool);

// Bind methods to preserve 'this' context
const healthCheck = healthController.healthCheck.bind(healthController);

/**
 * 20. GET /api/v1/health
 * System health check endpoint
 */
router.get('/', healthCheck);

module.exports = router;

