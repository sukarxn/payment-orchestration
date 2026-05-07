const crypto = require('crypto');
const logger = require('../utils/logger');
const { AppError } = require('../errors');

const IDEMPOTENCY_KEY_EXPIRY_HOURS = 24;
const IDEMPOTENCY_STATUS = Object.freeze({
  PROCESSING: 'PROCESSING',
  COMPLETED: 'COMPLETED',
  FAILED: 'FAILED',
});

/**
 * IdempotencyService implements the locking strategy from A4.1
 * Ensures that duplicate payment requests with the same idempotency key
 * are handled safely without creating duplicate charges.
 */
class IdempotencyService {
  constructor(pool) {
    if (!pool) {
      throw new Error('Database pool is required for IdempotencyService');
    }
    this.pool = pool;
  }

  /**
   * Generates a hash of the payment request for integrity verification
   * Helps detect if the same idempotency key is being reused with different requests
   */
  _hashRequest(requestData) {
    const serialized = JSON.stringify(requestData);
    return crypto
      .createHash('sha256')
      .update(serialized)
      .digest('hex');
  }

  /**
   * Step 1: Check if idempotency key exists in the store
   * Returns the existing entry if found, null otherwise
   */
  async getIdempotencyState(idempotencyKey) {
    const query = `
      SELECT key, request_hash, status, response_code, response_body, created_at, expires_at
      FROM idempotency_keys
      WHERE key = $1
    `;

    try {
      const result = await this.pool.query(query, [idempotencyKey]);
      if (result.rows.length === 0) {
        return null;
      }

      const row = result.rows[0];
      logger.debug(
        { idempotencyKey, status: row.status },
        'Idempotency key found'
      );

      return {
        key: row.key,
        requestHash: row.request_hash,
        status: row.status,
        responseCode: row.response_code,
        responseBody: row.response_body,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
      };
    } catch (error) {
      logger.error(
        { error: error.message, idempotencyKey },
        'Error retrieving idempotency state'
      );
      throw new AppError(
        'IDEMPOTENCY_LOOKUP_ERROR',
        'Failed to check idempotency key state',
        500,
        { idempotencyKey }
      );
    }
  }

  /**
   * Step 2: Attempt to acquire a lock by inserting a new idempotency key entry
   * Uses INSERT logic to atomically check and lock in one operation
   * Returns true if lock acquired, false if race condition detected
   */
  async acquireIdempotencyLock(idempotencyKey, requestData) {
    const requestHash = this._hashRequest(requestData);
    const expiresAt = new Date(Date.now() + IDEMPOTENCY_KEY_EXPIRY_HOURS * 60 * 60 * 1000);

    const query = `
      INSERT INTO idempotency_keys (key, request_hash, status, expires_at)
      VALUES ($1, $2, $3, $4)
      ON CONFLICT DO NOTHING
      RETURNING key
    `;

    try {
      const result = await this.pool.query(query, [
        idempotencyKey,
        requestHash,
        IDEMPOTENCY_STATUS.PROCESSING,
        expiresAt,
      ]);

      if (result.rows.length === 0) {
        // Race condition: another request got the lock
        logger.warn(
          { idempotencyKey },
          'Lock acquisition failed - another request already processing this key'
        );
        return false;
      }

      logger.debug(
        { idempotencyKey, expiresAt },
        'Idempotency lock acquired'
      );
      return true;
    } catch (error) {
      logger.error(
        { error: error.message, idempotencyKey },
        'Error acquiring idempotency lock'
      );
      throw new AppError(
        'IDEMPOTENCY_LOCK_ERROR',
        'Failed to acquire idempotency lock',
        500,
        { idempotencyKey }
      );
    }
  }

  /**
   * Step 4: Mark idempotency key as COMPLETED and cache the response
   * Called after successful payment processing
   */
  async markCompleted(idempotencyKey, responseCode, responseBody) {
    const query = `
      UPDATE idempotency_keys
      SET status = $1, response_code = $2, response_body = $3
      WHERE key = $4
    `;

    try {
      await this.pool.query(query, [
        IDEMPOTENCY_STATUS.COMPLETED,
        responseCode,
        responseBody,
        idempotencyKey,
      ]);

      logger.debug(
        { idempotencyKey, responseCode },
        'Idempotency key marked as completed'
      );
    } catch (error) {
      logger.error(
        { error: error.message, idempotencyKey },
        'Error marking idempotency key as completed'
      );
      throw new AppError(
        'IDEMPOTENCY_UPDATE_ERROR',
        'Failed to cache idempotency response',
        500,
        { idempotencyKey }
      );
    }
  }

  /**
   * Step 5: Mark idempotency key as FAILED on processing error
   * This allows the same key to be retried with the same or different request
   * as per the idempotency key strategy (failed attempts don't consume the key)
   */
  async markFailed(idempotencyKey) {
    const query = `
      UPDATE idempotency_keys
      SET status = $1
      WHERE key = $2
    `;

    try {
      await this.pool.query(query, [
        IDEMPOTENCY_STATUS.FAILED,
        idempotencyKey,
      ]);

      logger.debug(
        { idempotencyKey },
        'Idempotency key marked as failed'
      );
    } catch (error) {
      logger.error(
        { error: error.message, idempotencyKey },
        'Error marking idempotency key as failed'
      );
      throw new AppError(
        'IDEMPOTENCY_UPDATE_ERROR',
        'Failed to mark idempotency key as failed',
        500,
        { idempotencyKey }
      );
    }
  }

  /**
   * Validates the idempotency key format (UUID)
   */
  isValidIdempotencyKey(key) {
    if (!key || typeof key !== 'string') {
      return false;
    }

    // UUID v4 format: 8-4-4-4-12 hex characters
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return uuidRegex.test(key);
  }

  /**
   * Complete idempotency workflow implementation from A4.1
   * Orchestrates the entire process from lock acquisition to response caching
   *
   * Usage:
   * const result = await idempotencyService.processWithIdempotency(
   *   idempotencyKey,
   *   requestData,
   *   async () => gateway.charge(requestData)
   * );
   *
   * @param {string} idempotencyKey - UUID from client
   * @param {object} requestData - Payment request payload
   * @param {function} processor - Async function that performs the actual payment processing
   * @returns {object} - { isRetry: boolean, result: object }
   * @throws {AppError} - With 409 status for conflict, 500 for server errors
   */
  async processWithIdempotency(idempotencyKey, requestData, processor) {
    if (!this.isValidIdempotencyKey(idempotencyKey)) {
      throw new AppError(
        'INVALID_IDEMPOTENCY_KEY',
        'Idempotency key must be a valid UUID (v4)',
        400,
        { idempotencyKey }
      );
    }

    // Step 1: Check if this key has been seen before
    const existing = await this.getIdempotencyState(idempotencyKey);

    if (existing !== null) {
      if (existing.status === IDEMPOTENCY_STATUS.PROCESSING) {
        // Another request with same key is in-flight
        logger.warn(
          { idempotencyKey },
          'Conflict: Request already in progress with this idempotency key'
        );
        throw new AppError(
          'IDEMPOTENCY_CONFLICT',
          'Request already in progress with this idempotency key',
          409,
          { idempotencyKey, status: existing.status }
        );
      }

      if (existing.status === IDEMPOTENCY_STATUS.COMPLETED) {
        // Return cached response from original request
        logger.debug(
          { idempotencyKey },
          'Returning cached response for completed idempotent request'
        );
        return {
          isRetry: true,
          cached: true,
          responseCode: existing.responseCode,
          result: existing.responseBody,
        };
      }

      if (existing.status === IDEMPOTENCY_STATUS.FAILED) {
        // Allow retry on failed attempts
        logger.debug(
          { idempotencyKey },
          'Previous attempt failed, allowing retry'
        );
        // Continue with new processing attempt
      }
    }

    // Step 2: Lock the key to prevent concurrent duplicates
    const lockAcquired = await this.acquireIdempotencyLock(
      idempotencyKey,
      requestData
    );

    if (!lockAcquired) {
      // Race condition: another thread got the lock
      logger.warn(
        { idempotencyKey },
        'Conflict: Failed to acquire idempotency lock due to race condition'
      );
      throw new AppError(
        'IDEMPOTENCY_CONFLICT',
        'Request already in progress with this idempotency key',
        409,
        { idempotencyKey }
      );
    }

    try {
      // Step 3: Process the actual payment
      logger.debug(
        { idempotencyKey },
        'Processing payment with idempotency lock held'
      );
      const result = await processor();

      // Step 4: Cache the response
      // Extract HTTP status code from result or default to 200
      const responseCode = result.statusCode || result.code || 200;
      await this.markCompleted(idempotencyKey, responseCode, result);

      logger.info(
        { idempotencyKey, responseCode },
        'Payment processed and cached successfully'
      );

      return {
        isRetry: false,
        cached: false,
        responseCode,
        result,
      };
    } catch (error) {
      // Step 5: On failure, mark key as failed (allow retry)
      logger.error(
        { error: error.message, idempotencyKey },
        'Error during payment processing'
      );
      
      try {
        await this.markFailed(idempotencyKey);
      } catch (updateError) {
        logger.error(
          { error: updateError.message, idempotencyKey },
          'Failed to mark idempotency key as failed'
        );
        // Don't mask the original error, but log the failure
      }

      throw error;
    }
  }
}

module.exports = IdempotencyService;
