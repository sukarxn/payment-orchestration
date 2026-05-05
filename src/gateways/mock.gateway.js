const { GatewayError } = require('../errors');
const PaymentGateway = require('./base.gateway');

const DEFAULT_DELAY_MS = 0;
const DEFAULT_SCENARIO = 'success';
const SUPPORTED_SCENARIOS = Object.freeze([
  'success',
  'timeout',
  '5xx',
  'decline',
  'rate_limit',
]);

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class MockPaymentGateway extends PaymentGateway {
  constructor({ gatewayName, config = {} } = {}) {
    super({ gatewayName, config });
  }

  async simulate(operation, successStatus, payload = {}, options = {}) {
    const scenario = this.resolveScenario(operation, options);
    const delayMs = this.resolveDelay(operation, options);

    await sleep(delayMs);

    if (scenario === 'decline') {
      return this.buildDeclineResponse(operation, payload);
    }

    if (scenario === 'timeout') {
      throw new GatewayError(this.getName(), `${operation} timed out`, {
        operation,
        scenario,
        retryable: true,
        statusCode: 504,
      });
    }

    if (scenario === '5xx') {
      throw new GatewayError(this.getName(), `${operation} failed with upstream 5xx`, {
        operation,
        scenario,
        retryable: true,
        statusCode: 502,
      });
    }

    if (scenario === 'rate_limit') {
      throw new GatewayError(this.getName(), `${operation} was rate limited`, {
        operation,
        scenario,
        retryable: true,
        statusCode: 429,
      });
    }

    return this.buildSuccessResponse(operation, successStatus, payload);
  }

  resolveScenario(operation, options) {
    const scenario =
      options.scenario ||
      this.getConfig().scenarios?.[operation] ||
      this.getConfig().scenario ||
      DEFAULT_SCENARIO;

    if (!SUPPORTED_SCENARIOS.includes(scenario)) {
      throw new TypeError(
        `Unsupported ${this.constructor.name.replace('Adapter', '')} scenario "${scenario}" for ${operation}`
      );
    }

    return scenario;
  }

  resolveDelay(operation, options) {
    return (
      options.delayMs ??
      this.getConfig().delaysMs?.[operation] ??
      this.getConfig().delayMs ??
      DEFAULT_DELAY_MS
    );
  }

  buildSuccessResponse(operation, status, payload) {
    const paymentId = payload.paymentId || payload.transactionId || 'mock-transaction';

    return {
      ok: true,
      gateway: this.getName(),
      operation,
      status,
      gatewayReference: `${this.getName()}_${operation}_${paymentId}`,
      response: {
        id: `${this.getName()}_${operation}_${paymentId}`,
        entity: 'event',
        status,
        amountPaise: payload.amountPaise ?? null,
        currency: payload.currency || 'INR',
      },
    };
  }

  buildDeclineResponse(operation, payload) {
    const paymentId = payload.paymentId || payload.transactionId || 'mock-transaction';

    return {
      ok: false,
      gateway: this.getName(),
      operation,
      status: 'declined',
      gatewayReference: `${this.getName()}_${operation}_${paymentId}`,
      response: {
        code: 'DECLINED',
        description: `${operation} declined by issuer`,
        amountPaise: payload.amountPaise ?? null,
        currency: payload.currency || 'INR',
      },
    };
  }
}

MockPaymentGateway.SUPPORTED_SCENARIOS = SUPPORTED_SCENARIOS;

module.exports = MockPaymentGateway;
