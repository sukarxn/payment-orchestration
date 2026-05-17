require('dotenv').config();
const fs   = require('fs');
const path = require('path');
const { Pool } = require('pg');

const pool = new Pool({
  host:     process.env.DB_HOST,
  port:     process.env.DB_PORT,
  database: process.env.DB_NAME,
  user:     process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS _schema_migrations (
      id SERIAL PRIMARY KEY,
      name VARCHAR(255) NOT NULL UNIQUE,
      executed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const migrationDir = path.join(__dirname, '..', 'migrations');
  const files = fs.readdirSync(migrationDir)
    .filter(f => f.endsWith('.sql'))
    .sort();

  for (const file of files) {
    // Check if migration has already been run
    const result = await pool.query(
      'SELECT * FROM _schema_migrations WHERE name = $1',
      [file]
    );

    if (result.rows.length > 0) {
      console.log(`⊘ ${file} (already run)`);
      continue;
    }

    const sql = fs.readFileSync(path.join(migrationDir, file), 'utf8');
    try {
      await pool.query(sql);
      
      // Record migration as executed
      await pool.query(
        'INSERT INTO _schema_migrations (name) VALUES ($1)',
        [file]
      );
      
      console.log(`✓ ${file}`);
    } catch (err) {
      console.error(`✗ ${file}:`, err.message);
      process.exit(1);
    }
  }

  await pool.end();
  console.log('Migrations complete.');
}

migrate().catch(err => { console.error(err); process.exit(1); });
