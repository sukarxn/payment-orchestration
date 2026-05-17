const { AppError } = require('../errors');
const logger = require('../utils/logger');

/**
 * Reconciliation Controller
 * Handles reconciliation operations and reporting
 */
class ReconciliationController {
  constructor(pool, reconciliationService) {
    this.pool = pool;
    this.reconciliationService = reconciliationService;
  }

  /**
   * POST /api/v1/reconciliation/trigger
   * Manually trigger reconciliation run
   */
  async triggerReconciliation(req, res, next) {
    try {
      const requestId = req.id;

      logger.info(
        { requestId },
        'Triggering reconciliation run'
      );

      // Trigger reconciliation asynchronously
      const runId = await this.reconciliationService.triggerReconciliation();

      logger.info(
        { runId, requestId },
        'Reconciliation triggered'
      );

      res.json({
        success: true,
        data: {
          runId,
          status: 'PENDING',
          message: 'Reconciliation run triggered successfully',
        },
        requestId,
      });
    } catch (error) {
      logger.error(
        { error: error.message, requestId: req.id },
        'Failed to trigger reconciliation'
      );
      next(
        new AppError(
          'RECONCILIATION_TRIGGER_FAILED',
          'Failed to trigger reconciliation',
          500
        )
      );
    }
  }

  /**
   * GET /api/v1/reconciliation/reports/{run_id}
   * Get reconciliation report
   */
  async getReconciliationReport(req, res, next) {
    try {
      const { run_id } = req.params;
      const requestId = req.id;

      const result = await this.pool.query(
        `SELECT id, start_time, end_time, status, total_transactions, 
                matched_transactions, mismatched_transactions, summary, created_at
         FROM reconciliation_log
         WHERE id = $1`,
        [run_id]
      );

      if (result.rows.length === 0) {
        throw new AppError(
          'REPORT_NOT_FOUND',
          `Reconciliation report ${run_id} not found`,
          404
        );
      }

      const report = result.rows[0];

      res.json({
        success: true,
        data: {
          runId: report.id,
          startTime: report.start_time,
          endTime: report.end_time,
          status: report.status,
          summary: {
            totalTransactions: report.total_transactions,
            matched: report.matched_transactions,
            mismatched: report.mismatched_transactions,
            details: JSON.parse(report.summary || '{}'),
          },
          createdAt: report.created_at,
        },
        requestId,
      });
    } catch (error) {
      if (error instanceof AppError) {
        next(error);
      } else {
        logger.error(
          { error: error.message, requestId: req.id },
          'Failed to get reconciliation report'
        );
        next(
          new AppError(
            'REPORT_RETRIEVAL_FAILED',
            'Failed to retrieve reconciliation report',
            500
          )
        );
      }
    }
  }
}

module.exports = ReconciliationController;
