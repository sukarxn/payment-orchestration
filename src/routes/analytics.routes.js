const express = require('express');
const pool = require('../config/database');
const logger = require('../utils/logger');
const { AppError } = require('../errors');

const router = express.Router();

/**
 * GET /api/v1/analytics/success-rate
 * Gateway success rate analytics
 */
router.get('/success-rate', async (req, res, next) => {
  try {
    const requestId = req.id;
    const { gateway, period = '24h' } = req.query;

    // Calculate time range
    let timeRange = '24 hours';
    if (period === '7d') timeRange = '7 days';
    if (period === '30d') timeRange = '30 days';

    let query = `
      SELECT 
        gateway_name,
        COUNT(*) as total,
        SUM(CASE WHEN status = 'UP' THEN 1 ELSE 0 END) as successful,
        ROUND(100.0 * SUM(CASE WHEN status = 'UP' THEN 1 ELSE 0 END) / COUNT(*), 2) as success_rate
      FROM gateway_health_metrics
      WHERE last_checked >= NOW() - INTERVAL '${timeRange}'
    `;

    const params = [];
    if (gateway) {
      query += ` AND gateway_name = $1`;
      params.push(gateway);
    }

    query += ` GROUP BY gateway_name ORDER BY success_rate DESC`;

    const result = await pool.query(query, params);

    const data = result.rows.map((row) => ({
      gateway: row.gateway_name,
      total: row.total,
      successful: row.successful,
      successRate: parseFloat(row.success_rate),
    }));

    res.json({
      success: true,
      data: {
        period,
        metrics: data,
      },
      requestId,
    });
  } catch (error) {
    logger.error(
      { error: error.message, requestId: req.id },
      'Failed to get success rate analytics'
    );
    next(
      new AppError(
        'ANALYTICS_FAILED',
        'Failed to retrieve analytics',
        500
      )
    );
  }
});

/**
 * Optional: GET /api/v1/analytics/volume
 * Transaction volume analytics
 */
router.get('/volume', async (req, res, next) => {
  try {
    const requestId = req.id;
    const { period = '24h' } = req.query;

    // Calculate time range
    let timeRange = '24 hours';
    if (period === '7d') timeRange = '7 days';
    if (period === '30d') timeRange = '30 days';

    const result = await pool.query(
      `SELECT 
        DATE_TRUNC('hour', created_at) as hour,
        COUNT(*) as count,
        SUM(amount_paise::bigint) / 100::bigint as total_amount
       FROM transactions
       WHERE created_at >= NOW() - INTERVAL '${timeRange}'
       GROUP BY DATE_TRUNC('hour', created_at)
       ORDER BY hour DESC`
    );

    const data = result.rows.map((row) => ({
      timestamp: row.hour,
      transactionCount: row.count,
      totalAmount: row.total_amount,
    }));

    res.json({
      success: true,
      data: {
        period,
        volumeData: data,
      },
      requestId,
    });
  } catch (error) {
    logger.error(
      { error: error.message, requestId: req.id },
      'Failed to get volume analytics'
    );
    next(
      new AppError(
        'ANALYTICS_FAILED',
        'Failed to retrieve analytics',
        500
      )
    );
  }
});

module.exports = router;

