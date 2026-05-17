const express = require('express');
const pool = require('../config/database');
const ReconciliationController = require('../controllers/reconciliation.controller');

const router = express.Router();

// Placeholder reconciliation service
const reconciliationService = {
  triggerReconciliation: async () => {
    // Generate a unique run ID
    const { v4: uuidv4 } = require('uuid');
    return uuidv4();
  },
};

// Initialize controller
const reconciliationController = new ReconciliationController(pool, reconciliationService);

// Bind methods to preserve 'this' context
const triggerReconciliation = reconciliationController.triggerReconciliation.bind(reconciliationController);
const getReconciliationReport = reconciliationController.getReconciliationReport.bind(reconciliationController);

/**
 * 18. POST /api/v1/reconciliation/trigger
 * Manually trigger reconciliation run
 */
router.post('/trigger', triggerReconciliation);

/**
 * 19. GET /api/v1/reconciliation/reports/{run_id}
 * Get reconciliation report
 */
router.get('/reports/:run_id', getReconciliationReport);

module.exports = router;

