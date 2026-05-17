/**
 * Test Utilities for Failure Scenario Testing
 * 
 * Provides:
 * - Test database setup/teardown
 * - Mock gateway adapters for specific scenarios
 * - Helper functions for assertions
 * - Time manipulation utilities for timeout scenarios
 * - Concurrent request utilities
 */

const { Pool } = require('pg');
const logger = require('../../src/utils/logger');

class TestDatabaseHelper {
  constructor(connectionConfig = {}) {
    this.pool = new Pool({
      host: connectionConfig.host || process.env.DB_HOST || 'localhost',
      port: connectionConfig.port || process.env.DB_PORT || 5432,
      database: connectionConfig.database || process.env.DB_NAME || 'payment_orchestration_test',
      user: connectionConfig.user || process.env.DB_USER || 'postgres',
      password: connectionConfig.password || process.env.DB_PASSWORD || 'postgres',
      max: connectionConfig.max || 10,
    });
  }

  async connect() {
    return this.pool.connect();
  }

  async query(sql, params) {
    return this.pool.query(sql, params);
  }

  async clearTestData(merchantId) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      // Delete in dependency order
      await client.query(
        'DELETE FROM processed_webhook_events WHERE transaction_id IN (SELECT id FROM transactions WHERE merchant_id = $1)',
        [merchantId]
      );

      await client.query(
        'DELETE FROM transaction_state_log WHERE transaction_id IN (SELECT id FROM transactions WHERE merchant_id = $1)',
        [merchantId]
      );

      await client.query(
        'DELETE FROM idempotency_keys WHERE merchant_id = $1',
        [merchantId]
      );

      await client.query(
        'DELETE FROM transactions WHERE merchant_id = $1',
        [merchantId]
      );

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async getTransaction(transactionId) {
    const result = await this.pool.query(
      'SELECT * FROM transactions WHERE id = $1',
      [transactionId]
    );
    return result.rows[0] || null;
  }

  async getStateLog(transactionId) {
    const result = await this.pool.query(
      'SELECT * FROM transaction_state_log WHERE transaction_id = $1 ORDER BY created_at ASC',
      [transactionId]
    );
    return result.rows;
  }

  async getProcessedWebhooks(transactionId) {
    const result = await this.pool.query(
      'SELECT * FROM processed_webhook_events WHERE transaction_id = $1 ORDER BY created_at ASC',
      [transactionId]
    );
    return result.rows;
  }

  async getAnomalies(merchantId) {
    const result = await this.pool.query(
      `SELECT * FROM reconciliation_log 
       WHERE merchant_id = $1 AND status = 'ANOMALY_DETECTED'
       ORDER BY created_at DESC`,
      [merchantId]
    );
    return result.rows;
  }

  async insertTransactionInState(merchantId, state, amountPaise = 100000) {
    const { v4: uuidv4 } = require('uuid');
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      const result = await client.query(
        `INSERT INTO transactions 
         (merchant_id, merchant_order_id, amount_paise, currency, state, payment_method, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
         RETURNING *`,
        [merchantId, uuidv4(), amountPaise, 'INR', state, 'CARD']
      );

      const transaction = result.rows[0];

      await client.query(
        `INSERT INTO transaction_state_log 
         (transaction_id, event, from_state, to_state, status, created_at)
         VALUES ($1, $2, $3, $4, $5, NOW())`,
        [transaction.id, 'TEST_INSERT', null, state, 'APPLIED']
      );

      await client.query('COMMIT');
      return transaction;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }
}

class MockGatewayAdapter {
  constructor(gatewayName, behavior = {}) {
    this.gatewayName = gatewayName;
    this.behavior = behavior; // { delay, errorCode, shouldFail, etc }
    this.callCount = 0;
    this.calls = [];
  }

  async authorize(payload) {
    this.callCount++;
    this.calls.push({ method: 'authorize', payload, timestamp: Date.now() });
    
    if (this.behavior.delay) {
      await new Promise(resolve => setTimeout(resolve, this.behavior.delay));
    }

    if (this.behavior.shouldFail) {
      throw new Error(`${this.gatewayName} authorization failed: ${this.behavior.errorCode}`);
    }

    if (this.behavior.timeout) {
      return new Promise((resolve, reject) => {
        setTimeout(() => reject(new Error('TIMEOUT')), this.behavior.timeout);
      });
    }

    return {
      ok: true,
      id: `auth_${Date.now()}`,
      amount: payload.amountPaise,
      status: 'authorized',
    };
  }

  async capture(payload) {
    this.callCount++;
    this.calls.push({ method: 'capture', payload, timestamp: Date.now() });

    if (this.behavior.delay) {
      await new Promise(resolve => setTimeout(resolve, this.behavior.delay));
    }

    if (this.behavior.captureFailures !== undefined) {
      if (this.callCount <= this.behavior.captureFailures) {
        throw new Error('502 Bad Gateway');
      }
    }

    if (this.behavior.shouldFail) {
      throw new Error(`${this.gatewayName} capture failed: ${this.behavior.errorCode}`);
    }

    // Support partial capture
    const captureAmount = payload.amountPaise || payload.amount;

    return {
      ok: true,
      id: `capture_${Date.now()}`,
      amount: captureAmount,
      status: 'captured',
    };
  }

  async refund(payload) {
    this.callCount++;
    this.calls.push({ method: 'refund', payload, timestamp: Date.now() });

    if (this.behavior.shouldFail) {
      throw new Error(`${this.gatewayName} refund failed: ${this.behavior.errorCode}`);
    }

    return {
      ok: true,
      id: `refund_${Date.now()}`,
      amount: payload.amountPaise,
      status: 'refunded',
    };
  }

  async void(payload) {
    this.callCount++;
    this.calls.push({ method: 'void', payload, timestamp: Date.now() });

    if (this.behavior.shouldFail) {
      throw new Error(`${this.gatewayName} void failed: ${this.behavior.errorCode}`);
    }

    return {
      ok: true,
      id: `void_${Date.now()}`,
      status: 'voided',
    };
  }

  async verify(payload) {
    return {
      ok: true,
      status: 'verified',
    };
  }

  reset() {
    this.callCount = 0;
    this.calls = [];
  }
}

class ConcurrentRequestSimulator {
  static async executeSimultaneous(requestFunctions, options = {}) {
    const {
      maxConcurrency = 10,
      delayMs = 0,
    } = options;

    const results = [];
    const promises = [];

    for (let i = 0; i < requestFunctions.length; i++) {
      if (promises.length >= maxConcurrency) {
        const result = await Promise.race(promises);
        results.push(result);
        promises.splice(promises.indexOf(result), 1);
      }

      if (delayMs > 0) {
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }

      promises.push(
        requestFunctions[i]()
          .catch(error => ({ error }))
          .then(response => ({ ...response, index: i }))
      );
    }

    const remainingResults = await Promise.all(promises);
    results.push(...remainingResults);

    return results.sort((a, b) => a.index - b.index);
  }

  static async executeWithDelay(requestFn, delayMs) {
    await new Promise(resolve => setTimeout(resolve, delayMs));
    return requestFn();
  }
}

class TimeManipulator {
  constructor() {
    this.originalDateNow = Date.now;
    this.currentTime = Date.now();
  }

  advance(ms) {
    this.currentTime += ms;
  }

  set(timestamp) {
    this.currentTime = timestamp;
  }

  activate() {
    Date.now = () => this.currentTime;
  }

  deactivate() {
    Date.now = this.originalDateNow;
  }

  reset() {
    this.currentTime = this.originalDateNow();
  }
}

class WebhookPayloadBuilder {
  static razorpayPayment(overrides = {}) {
    return {
      event: 'payment.captured',
      payload: {
        payment: {
          id: `pay_${Date.now()}`,
          amount: 100000,
          status: 'captured',
          ...overrides.payment,
        },
      },
      ...overrides,
    };
  }

  static stripePayment(overrides = {}) {
    return {
      type: 'payment_intent.succeeded',
      data: {
        object: {
          id: `pi_${Date.now()}`,
          amount: 100000,
          status: 'succeeded',
          ...overrides.object,
        },
      },
      ...overrides,
    };
  }

  static payuPayment(overrides = {}) {
    return {
      event: 'payment.success',
      data: {
        id: `pyu_${Date.now()}`,
        amount: 100000,
        status: 'success',
        ...overrides.data,
      },
      ...overrides,
    };
  }

  static upiPayment(overrides = {}) {
    return {
      event: 'upi.payment.success',
      data: {
        vpa: 'user@bank',
        amount: 100000,
        status: 'success',
        ...overrides.data,
      },
      ...overrides,
    };
  }
}

class AssertionHelpers {
  static assertValidTransactionResponse(response) {
    expect(response).toHaveProperty('data');
    expect(response.data).toHaveProperty('id');
    expect(response.data).toHaveProperty('state');
    expect(response.data).toHaveProperty('amountPaise');
    expect(response.data).toHaveProperty('currency');
  }

  static assertValidStateLog(stateLog, expectedLength = null) {
    expect(Array.isArray(stateLog)).toBe(true);
    if (expectedLength !== null) {
      expect(stateLog.length).toBe(expectedLength);
    }

    stateLog.forEach(log => {
      expect(log).toHaveProperty('transaction_id');
      expect(log).toHaveProperty('event');
      expect(log).toHaveProperty('from_state');
      expect(log).toHaveProperty('to_state');
      expect(log).toHaveProperty('status');
    });
  }

  static assertStateTransition(stateLog, fromState, toState, event) {
    const transition = stateLog.find(
      log => log.from_state === fromState && 
             log.to_state === toState && 
             log.event === event
    );
    expect(transition).toBeDefined();
  }

  static assertNoStateTransition(stateLog, event) {
    const attempt = stateLog.find(log => log.event === event);
    expect(attempt).toBeUndefined();
  }

  static assertCircuitBreakerState(breaker, expectedState) {
    expect(breaker.getState()).toBe(expectedState);
  }

  static assertGatewayScore(score, minScore = 0, maxScore = 1) {
    expect(score).toBeGreaterThanOrEqual(minScore);
    expect(score).toBeLessThanOrEqual(maxScore);
  }
}

module.exports = {
  TestDatabaseHelper,
  MockGatewayAdapter,
  ConcurrentRequestSimulator,
  TimeManipulator,
  WebhookPayloadBuilder,
  AssertionHelpers,
};
