const CircuitBreaker = require('../../../src/gateways/circuit-breaker');

describe('CircuitBreaker', () => {
  test('starts closed and allows requests', () => {
    const breaker = new CircuitBreaker();

    expect(breaker.getState()).toBe(CircuitBreaker.STATES.CLOSED);
    expect(breaker.canRequest()).toBe(true);
  });

  test('opens after the configured failure threshold', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2 });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.CLOSED);

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.OPEN);
    expect(breaker.canRequest()).toBe(false);
  });

  test('resets failure count after success in closed state', () => {
    const breaker = new CircuitBreaker({ failureThreshold: 2 });

    breaker.recordFailure();
    breaker.recordSuccess();
    breaker.recordFailure();

    expect(breaker.getState()).toBe(CircuitBreaker.STATES.CLOSED);
  });

  test('moves from open to half-open after timeout', () => {
    let now = 1000;
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      openTimeoutMs: 500,
      now: () => now,
    });

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.OPEN);

    now = 1500;
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.HALF_OPEN);
    expect(breaker.canRequest()).toBe(true);
  });

  test('closes after enough half-open successes', () => {
    let now = 1000;
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      successThreshold: 2,
      openTimeoutMs: 500,
      now: () => now,
    });

    breaker.recordFailure();
    now = 1500;
    breaker.recordSuccess();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.HALF_OPEN);

    breaker.recordSuccess();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.CLOSED);
  });

  test('reopens on half-open failure', () => {
    let now = 1000;
    const breaker = new CircuitBreaker({
      failureThreshold: 1,
      openTimeoutMs: 500,
      now: () => now,
    });

    breaker.recordFailure();
    now = 1500;
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.HALF_OPEN);

    breaker.recordFailure();
    expect(breaker.getState()).toBe(CircuitBreaker.STATES.OPEN);
  });
});
