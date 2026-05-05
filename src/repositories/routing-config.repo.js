const pool = require('../config/database');

const DEFAULT_CONFIG_KEY = 'default';

async function getConfig(configKey = DEFAULT_CONFIG_KEY, client = pool) {
  const result = await client.query(
    'SELECT config_key, weights, thresholds, updated_at FROM routing_config WHERE config_key = $1',
    [configKey]
  );

  return result.rows[0] || null;
}

async function upsertConfig({
  configKey = DEFAULT_CONFIG_KEY,
  weights,
  thresholds = {},
}, client = pool) {
  const result = await client.query(
    `INSERT INTO routing_config (config_key, weights, thresholds, updated_at)
     VALUES ($1, $2, $3, NOW())
     ON CONFLICT (config_key)
     DO UPDATE SET
       weights = EXCLUDED.weights,
       thresholds = EXCLUDED.thresholds,
       updated_at = NOW()
     RETURNING config_key, weights, thresholds, updated_at`,
    [configKey, weights, thresholds]
  );

  return result.rows[0];
}

module.exports = {
  DEFAULT_CONFIG_KEY,
  getConfig,
  upsertConfig,
};
