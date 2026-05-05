const STATES = Object.freeze({
  CLOSED: 'CLOSED',
  OPEN: 'OPEN',
  HALF_OPEN: 'HALF_OPEN',
});

class CircuitBreaker {
  constructor({
    failureThreshold = 3,
    successThreshold = 2,
    openTimeoutMs = 30000,
    now = () => Date.now(),
  } = {}) {
    this.failureThreshold = failureThreshold;
    this.successThreshold = successThreshold;
    this.openTimeoutMs = openTimeoutMs;
    this.now = now;
    this.state = STATES.CLOSED;
    this.failureCount = 0;
    this.successCount = 0;
    this.openedAt = null;
  }

  getState() {
    if (this.state === STATES.OPEN && this.now() - this.openedAt >= this.openTimeoutMs) {
      this.state = STATES.HALF_OPEN;
      this.successCount = 0;
    }

    return this.state;
  }

  canRequest() {
    return this.getState() !== STATES.OPEN;
  }

  recordSuccess() {
    if (this.getState() === STATES.HALF_OPEN) {
      this.successCount += 1;

      if (this.successCount >= this.successThreshold) {
        this.#close();
      }

      return;
    }

    this.failureCount = 0;
  }

  recordFailure() {
    if (this.getState() === STATES.HALF_OPEN) {
      this.#open();
      return;
    }

    this.failureCount += 1;

    if (this.failureCount >= this.failureThreshold) {
      this.#open();
    }
  }

  #open() {
    this.state = STATES.OPEN;
    this.openedAt = this.now();
    this.failureCount = 0;
    this.successCount = 0;
  }

  #close() {
    this.state = STATES.CLOSED;
    this.openedAt = null;
    this.failureCount = 0;
    this.successCount = 0;
  }
}

CircuitBreaker.STATES = STATES;

module.exports = CircuitBreaker;
