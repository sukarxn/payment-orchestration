const { GatewayError } = require('../errors');
const CircuitBreaker = require('../gateways/circuit-breaker');

const DEFAULT_WEIGHTS = Object.freeze({
  success: 0.35,
  latency: 0.2,
  cost: 0.2,
  health: 0.15,
  fit: 0.1,
});

const DEFAULT_GATEWAYS = Object.freeze({
  razorpay: Object.freeze({
    costPercent: 2.0,
    fixedCostPaise: 200,
    health: 'healthy',
    supportedPaymentMethods: Object.freeze(['card', 'netbanking', 'upi', 'wallet']),
  }),
  stripe: Object.freeze({
    costPercent: 2.5,
    fixedCostPaise: 300,
    health: 'healthy',
    supportedPaymentMethods: Object.freeze(['card', 'wallet']),
  }),
  payu: Object.freeze({
    costPercent: 1.8,
    fixedCostPaise: 150,
    health: 'healthy',
    supportedPaymentMethods: Object.freeze(['card', 'netbanking', 'upi', 'wallet']),
  }),
  upi: Object.freeze({
    costPercent: 0,
    fixedCostPaise: 0,
    health: 'healthy',
    supportedPaymentMethods: Object.freeze(['upi']),
  }),
});

const HEALTH_SCORES = Object.freeze({
  healthy: 1,
  degraded: 0.5,
  down: 0,
});

class GatewayRouter {
  constructor({
    weights = DEFAULT_WEIGHTS,
    gatewayConfig = DEFAULT_GATEWAYS,
    circuitBreakers = {},
    failoverTimeoutMs = 2000,
  } = {}) {
    this.weights = { ...DEFAULT_WEIGHTS, ...weights };
    this.gatewayConfig = gatewayConfig;
    this.circuitBreakers = circuitBreakers;
    this.failoverTimeoutMs = failoverTimeoutMs;
  }

  scoreGateway(gateway, candidates, { amountPaise, paymentMethod }) {
    const enrichedCandidates = candidates.map(candidate => this.#enrich(candidate));
    const candidate = this.#enrich(gateway);
    const latencyRange = range(enrichedCandidates.map(item => item.p95LatencyMs));
    const costRange = range(enrichedCandidates.map(item => calculateCostPaise(item, amountPaise)));
    const successRate = getSuccessRate(candidate);
    const normalizedLatency = normalize(candidate.p95LatencyMs, latencyRange);
    const normalizedCost = normalize(calculateCostPaise(candidate, amountPaise), costRange);
    const healthScore = HEALTH_SCORES[candidate.health] ?? 0;
    const fitScore = candidate.supportedPaymentMethods.includes(paymentMethod) ? 1 : 0;

    const breakdown = {
      normalizedSuccessRate: round(successRate),
      normalizedLatency: round(normalizedLatency),
      normalizedCost: round(normalizedCost),
      healthScore,
      fitScore,
    };

    const score =
      (this.weights.success * successRate) +
      (this.weights.latency * (1 - normalizedLatency)) +
      (this.weights.cost * (1 - normalizedCost)) +
      (this.weights.health * healthScore) +
      (this.weights.fit * fitScore);

    return {
      gateway: candidate.gateway,
      score: round(score),
      breakdown,
    };
  }

  rankGateways(candidates, context) {
    return candidates
      .map(candidate => ({
        ...candidate,
        ...this.scoreGateway(candidate, candidates, context),
      }))
      .sort((a, b) => b.score - a.score || a.gateway.localeCompare(b.gateway));
  }

  async routeWithFailover({
    adapters,
    candidates,
    operation,
    payload = {},
    paymentMethod,
    amountPaise,
    timeoutMs = this.failoverTimeoutMs,
  }) {
    const ranked = this.rankGateways(candidates, { amountPaise, paymentMethod });
    const attempts = [];
    const startedAt = Date.now();

    for (const candidate of ranked) {
      const adapter = adapters[candidate.gateway];
      const breaker = this.#getBreaker(candidate.gateway);

      if (!adapter || !breaker.canRequest() || candidate.breakdown.fitScore === 0) {
        continue;
      }

      try {
        const result = await withTimeout(
          adapter[operation](payload),
          timeoutMs,
          candidate.gateway,
          operation
        );

        attempts.push({ gateway: candidate.gateway, ok: result.ok });

        if (result.ok === false) {
          breaker.recordFailure();
          continue;
        }

        breaker.recordSuccess();

        return {
          gateway: candidate.gateway,
          result,
          attempts,
          elapsedMs: Date.now() - startedAt,
        };
      } catch (error) {
        breaker.recordFailure();
        attempts.push({
          gateway: candidate.gateway,
          ok: false,
          errorCode: error.code || 'GATEWAY_ATTEMPT_FAILED',
        });
      }
    }

    throw new GatewayError('router', 'No gateway succeeded during failover', {
      attempts,
      elapsedMs: Date.now() - startedAt,
    });
  }

  #enrich(candidate) {
    const config = this.gatewayConfig[candidate.gateway] || {};
    return {
      ...config,
      ...candidate,
      supportedPaymentMethods: candidate.supportedPaymentMethods || config.supportedPaymentMethods || [],
      health: candidate.health || config.health || 'down',
    };
  }

  #getBreaker(gateway) {
    if (!this.circuitBreakers[gateway]) {
      this.circuitBreakers[gateway] = new CircuitBreaker();
    }

    return this.circuitBreakers[gateway];
  }
}

function getSuccessRate(candidate) {
  if (candidate.totalCount > 0 && candidate.successCount !== undefined) {
    return candidate.successCount / candidate.totalCount;
  }

  if (candidate.successRate > 1) {
    return candidate.successRate / 100;
  }

  return candidate.successRate || 0;
}

function calculateCostPaise(candidate, amountPaise) {
  const amount = Number(amountPaise || 0);
  return ((Number(candidate.costPercent || 0) / 100) * amount) + Number(candidate.fixedCostPaise || 0);
}

function range(values) {
  return {
    min: Math.min(...values),
    max: Math.max(...values),
  };
}

function normalize(value, { min, max }) {
  if (max === min) {
    return 0;
  }

  return (value - min) / (max - min);
}

function round(value) {
  return Math.round(value * 10000) / 10000;
}

function withTimeout(promise, timeoutMs, gateway, operation) {
  let timeoutId;

  return Promise.race([
    promise.finally(() => clearTimeout(timeoutId)),
    new Promise((_, reject) => {
      timeoutId = setTimeout(() => {
        reject(new GatewayError(gateway, `${operation} exceeded failover timeout`, {
          operation,
          retryable: true,
          statusCode: 504,
        }));
      }, timeoutMs);
    }),
  ]);
}

GatewayRouter.DEFAULT_WEIGHTS = DEFAULT_WEIGHTS;
GatewayRouter.DEFAULT_GATEWAYS = DEFAULT_GATEWAYS;
GatewayRouter.HEALTH_SCORES = HEALTH_SCORES;

module.exports = GatewayRouter;
