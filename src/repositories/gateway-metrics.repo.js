const pool = require('../config/database');

async function listLatestMetrics(client = pool) {
  const result = await client.query(
    `SELECT DISTINCT ON (gateway)
       gateway,
       success_rate,
       p95_latency_ms,
       total_transactions,
       recorded_at
     FROM gateway_health_metrics
     ORDER BY gateway, recorded_at DESC`
  );

  return result.rows.map(row => ({
    gateway: row.gateway,
    successRate: Number(row.success_rate),
    p95LatencyMs: Number(row.p95_latency_ms),
    totalCount: Number(row.total_transactions),
    recordedAt: row.recorded_at,
  }));
}

async function insertMetric({
  gateway,
  successRate,
  p95LatencyMs,
  totalTransactions,
  recordedAt,
}, client = pool) {
  const result = await client.query(
    `INSERT INTO gateway_health_metrics (
       gateway,
       success_rate,
       p95_latency_ms,
       total_transactions,
       recorded_at
     ) VALUES ($1, $2, $3, $4, COALESCE($5, NOW()))
     RETURNING gateway, success_rate, p95_latency_ms, total_transactions, recorded_at`,
    [gateway, successRate, p95LatencyMs, totalTransactions, recordedAt || null]
  );

  return result.rows[0];
}

module.exports = {
  insertMetric,
  listLatestMetrics,
};
