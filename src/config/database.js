const { Pool } = require('pg');
const config = require('./index');

const pool = new Pool({
  host:     config.DB_HOST,
  port:     config.DB_PORT,
  database: config.DB_NAME,
  user:     config.DB_USER,
  password: config.DB_PASSWORD,
  max:      config.DB_POOL_MAX,
});

module.exports = pool;
