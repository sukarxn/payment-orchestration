const logger = require('../utils/logger');
const { AppError } = require('../errors');
const { v4: uuidv4 } = require('uuid');

/**
 * Reconciliation Engine (from A5.5)
 * Batch job that compares transactions in database with gateway records
 * Detects discrepancies and generates reconciliation reports
 * Implements anomaly detection and alerting
 */
class ReconciliationEngine {
  constructor(pool, gateways = {}) {
    this.pool = pool;
    this.gateways = gateways;
  }

  /**
   * Trigger a reconciliation run
   * Creates a new reconciliation record and starts processing asynchronously
   */
  async triggerReconciliation(timeRange = 'last_24h') {
    const runId = uuidv4();
    const client = await this.pool.connect();

    try {
      await client.query('BEGIN');

      // Create reconciliation log entry
      await client.query(
        `INSERT INTO reconciliation_log (id, start_time, status, created_at)
         VALUES ($1, NOW(), $2, NOW())`,
        [runId, 'PROCESSING']
      );

      await client.query('COMMIT');

      logger.info({ runId, timeRange }, 'Reconciliation run initiated');

      // Process asynchronously (in background job)
      this.processReconciliation(runId, timeRange).catch((error) => {
        logger.error(
          { error: error.message, runId },
          'Reconciliation processing failed'
        );
      });

      return runId;
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error(
        { error: error.message },
        'Failed to initiate reconciliation'
      );
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Process reconciliation - compares database with gateway records
   */
  async processReconciliation(runId, timeRange) {
    const client = await this.pool.connect();
    const startTime = new Date();

    try {
      await client.query('BEGIN');

      // Fetch transactions from database
      const dbTransactions = await client.query(
        `SELECT id, merchant_id, merchant_order_id, amount_paise, currency, state, gateway_reference, updated_at
         FROM transactions
         WHERE state IN ('CAPTURED', 'SETTLEMENT_COMPLETED', 'REFUNDED', 'PARTIALLY_REFUNDED')
         AND updated_at >= NOW() - INTERVAL '24 hours'
         ORDER BY updated_at DESC`
      );

      logger.info(
        { runId, count: dbTransactions.rows.length },
        'Fetched transactions from database'
      );

      // Fetch gateway records for each gateway
      const gatewayRecords = await this.fetchGatewayRecords(client, timeRange);

      logger.info(
        { runId, gateways: Object.keys(gatewayRecords) },
        'Fetched gateway records'
      );

      // Compare and detect mismatches
      const reconciliationResult = await this.compareRecords(
        dbTransactions.rows,
        gatewayRecords
      );

      // Detect anomalies
      const anomalies = this.detectAnomalies(reconciliationResult);

      // Alert on critical anomalies
      if (anomalies.critical.length > 0) {
        await this.alertAnomalies(runId, anomalies.critical, 'CRITICAL');
      }

      if (anomalies.warning.length > 0) {
        await this.alertAnomalies(runId, anomalies.warning, 'WARNING');
      }

      // Store reconciliation summary
      await client.query(
        `UPDATE reconciliation_log
         SET end_time = NOW(),
             status = $1,
             total_transactions = $2,
             matched_transactions = $3,
             mismatched_transactions = $4,
             summary = $5
         WHERE id = $6`,
        [
          'COMPLETED',
          reconciliationResult.total,
          reconciliationResult.matched,
          reconciliationResult.mismatched,
          JSON.stringify({
            anomalies,
            gatewayBreakdown: reconciliationResult.byGateway,
            processingTimeMs: Date.now() - startTime.getTime(),
          }),
          runId,
        ]
      );

      await client.query('COMMIT');

      logger.info(
        {
          runId,
          matched: reconciliationResult.matched,
          mismatched: reconciliationResult.mismatched,
          critical: anomalies.critical.length,
          warning: anomalies.warning.length,
        },
        'Reconciliation completed'
      );
    } catch (error) {
      await client.query('ROLLBACK');
      logger.error(
        { error: error.message, runId },
        'Reconciliation processing error'
      );

      // Mark as failed
      try {
        await this.pool.query(
          `UPDATE reconciliation_log
           SET status = $1, end_time = NOW(), summary = $2
           WHERE id = $3`,
          ['FAILED', JSON.stringify({ error: error.message }), runId]
        );
      } catch (updateError) {
        logger.error(
          { error: updateError.message },
          'Failed to update reconciliation status'
        );
      }
    } finally {
      client.release();
    }
  }

  /**
   * Fetch transaction records from each gateway
   * This is a placeholder - in production, would call actual gateway APIs
   */
  async fetchGatewayRecords(client, timeRange) {
    const records = {};

    // Placeholder implementations for each gateway
    const gateways = ['razorpay', 'stripe', 'payu', 'upi'];

    for (const gateway of gateways) {
      try {
        // In production, would call actual gateway API
        records[gateway] = await this.fetchGatewayTransactions(gateway, timeRange);
      } catch (error) {
        logger.warn(
          { gateway, error: error.message },
          'Failed to fetch gateway records'
        );
        records[gateway] = [];
      }
    }

    return records;
  }

  /**
   * Placeholder for fetching gateway transactions
   * In production, would call actual gateway APIs
   */
  async fetchGatewayTransactions(gateway, timeRange) {
    logger.debug({ gateway }, 'Fetching gateway transactions');
    // Placeholder - return empty array
    // In production: call Razorpay API, Stripe API, etc.
    return [];
  }

  /**
   * Compare database records with gateway records
   */
  async compareRecords(dbTransactions, gatewayRecords) {
    const result = {
      total: dbTransactions.length,
      matched: 0,
      mismatched: 0,
      byGateway: {},
      mismatches: [],
    };

    for (const dbTx of dbTransactions) {
      if (!dbTx.gateway_reference) {
        continue; // Skip transactions without gateway reference
      }

      // Parse gateway name from reference or look it up
      const gateway = this.extractGatewayFromReference(dbTx.gateway_reference);
      const gatewayRecordsList = gatewayRecords[gateway] || [];

      // Find matching gateway record
      const matchingRecord = gatewayRecordsList.find(
        (gr) => gr.reference === dbTx.gateway_reference
      );

      if (!matchingRecord) {
        result.mismatched++;
        result.mismatches.push({
          transactionId: dbTx.id,
          type: 'GATEWAY_RECORD_MISSING',
          dbAmount: dbTx.amount_paise,
          gatewayAmount: null,
          dbState: dbTx.state,
          gatewayState: null,
        });
      } else if (matchingRecord.amount !== parseInt(dbTx.amount_paise)) {
        result.mismatched++;
        result.mismatches.push({
          transactionId: dbTx.id,
          type: 'AMOUNT_MISMATCH',
          dbAmount: dbTx.amount_paise,
          gatewayAmount: matchingRecord.amount,
          dbState: dbTx.state,
          gatewayState: matchingRecord.status,
        });
      } else {
        result.matched++;
      }

      // Track by gateway
      if (!result.byGateway[gateway]) {
        result.byGateway[gateway] = { matched: 0, mismatched: 0 };
      }

      if (matchingRecord && matchingRecord.amount === parseInt(dbTx.amount_paise)) {
        result.byGateway[gateway].matched++;
      } else {
        result.byGateway[gateway].mismatched++;
      }
    }

    return result;
  }

  /**
   * Extract gateway name from reference
   */
  extractGatewayFromReference(reference) {
    if (reference.startsWith('rp_')) return 'razorpay';
    if (reference.startsWith('pi_')) return 'stripe';
    if (reference.startsWith('py_')) return 'payu';
    if (reference.startsWith('upi_')) return 'upi';
    return 'unknown';
  }

  /**
   * Anomaly Detection
   * Identifies critical mismatches and warning patterns
   */
  detectAnomalies(reconciliationResult) {
    const anomalies = {
      critical: [],
      warning: [],
    };

    // Critical: Amount mismatches (fraud indicators)
    const amountMismatches = reconciliationResult.mismatches.filter(
      (m) => m.type === 'AMOUNT_MISMATCH'
    );
    if (amountMismatches.length > 0) {
      anomalies.critical.push({
        type: 'AMOUNT_MISMATCH',
        count: amountMismatches.length,
        percentage:
          ((amountMismatches.length / reconciliationResult.total) * 100).toFixed(2),
        details: amountMismatches.slice(0, 5), // First 5
      });
    }

    // Critical: Missing gateway records (settlement failures)
    const missingRecords = reconciliationResult.mismatches.filter(
      (m) => m.type === 'GATEWAY_RECORD_MISSING'
    );
    if (missingRecords.length > reconciliationResult.total * 0.05) {
      // > 5% missing
      anomalies.critical.push({
        type: 'MISSING_GATEWAY_RECORDS',
        count: missingRecords.length,
        percentage: ((missingRecords.length / reconciliationResult.total) * 100).toFixed(2),
      });
    }

    // Warning: Low match rate
    const matchRate =
      (reconciliationResult.matched / reconciliationResult.total) * 100;
    if (matchRate < 95) {
      anomalies.warning.push({
        type: 'LOW_MATCH_RATE',
        matchRate: matchRate.toFixed(2),
        threshold: 95,
      });
    }

    // Warning: Gateway-specific issues
    for (const [gateway, stats] of Object.entries(reconciliationResult.byGateway)) {
      const gatewayMatchRate = (stats.matched / (stats.matched + stats.mismatched)) * 100;
      if (gatewayMatchRate < 90) {
        anomalies.warning.push({
          type: 'GATEWAY_MISMATCH',
          gateway,
          matchRate: gatewayMatchRate.toFixed(2),
        });
      }
    }

    return anomalies;
  }

  /**
   * Alert on anomalies
   * In production, would send alerts to monitoring/alerting system
   */
  async alertAnomalies(runId, anomalies, severity) {
    logger.warn(
      {
        runId,
        severity,
        anomalyCount: anomalies.length,
        anomalies,
      },
      `Reconciliation anomalies detected - ${severity}`
    );

    // Alerts are persisted to the database and can be consumed by monitoring systems

    try {
      await this.pool.query(
        `INSERT INTO reconciliation_alerts (run_id, severity, anomalies, created_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT DO NOTHING`,
        [runId, severity, JSON.stringify(anomalies)]
      );
    } catch (error) {
      logger.error(
        { error: error.message },
        'Failed to store reconciliation alert'
      );
    }
  }
}

module.exports = ReconciliationEngine;
