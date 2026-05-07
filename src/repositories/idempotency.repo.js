/**
 * IdempotencyRepository handles all database operations for idempotency keys.
 * Provides a data access layer for the IdempotencyService.
 */

class IdempotencyRepository {
  constructor(pool) {
    if (!pool) {
      throw new Error('Database pool is required for IdempotencyRepository');
    }
    this.pool = pool;
  }

  /**
   * Get idempotency key entry
   */
  async findByKey(key) {
    const result = await this.pool.query(
      `SELECT key, request_hash, status, response_code, response_body, created_at, expires_at
       FROM idempotency_keys
       WHERE key = $1`,
      [key]
    );

    return result.rows[0] || null;
  }

  /**
   * Try to insert a new idempotency key entry
   * Uses ON CONFLICT DO NOTHING for atomic lock semantics
   * Returns true if inserted, false if key already exists
   */
  async tryAcquireLock(key, requestHash, expiresAt) {
    const result = await this.pool.query(
      `INSERT INTO idempotency_keys (key, request_hash, status, expires_at)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING
       RETURNING key`,
      [key, requestHash, 'PROCESSING', expiresAt]
    );

    return result.rows.length > 0;
  }

  /**
   * Update idempotency key to COMPLETED status with cached response
   */
  async markCompleted(key, responseCode, responseBody) {
    await this.pool.query(
      `UPDATE idempotency_keys
       SET status = $1, response_code = $2, response_body = $3
       WHERE key = $4`,
      ['COMPLETED', responseCode, responseBody, key]
    );
  }

  /**
   * Update idempotency key to FAILED status
   */
  async markFailed(key) {
    await this.pool.query(
      `UPDATE idempotency_keys
       SET status = $1
       WHERE key = $2`,
      ['FAILED', key]
    );
  }

  /**
   * Clean up expired idempotency keys
   * Useful for maintenance/cron jobs
   */
  async deleteExpired() {
    const result = await this.pool.query(
      `DELETE FROM idempotency_keys
       WHERE expires_at < NOW()`
    );

    return result.rowCount;
  }
}

module.exports = IdempotencyRepository;
