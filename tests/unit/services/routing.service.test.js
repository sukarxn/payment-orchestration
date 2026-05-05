const { GatewayError } = require('../../../src/errors');
const CircuitBreaker = require('../../../src/gateways/circuit-breaker');
const GatewayRouter = require('../../../src/services/routing.service');

function candidates() {
  return [
    {
      gateway: 'fastpay',
      successCount: 90,
      totalCount: 100,
      p95LatencyMs: 100,
      costPercent: 1,
      fixedCostPaise: 0,
      health: 'healthy',
      supportedPaymentMethods: ['card'],
    },
    {
      gateway: 'slowpay',
      successCount: 80,
      totalCount: 100,
      p95LatencyMs: 200,
      costPercent: 2,
      fixedCostPaise: 0,
      health: 'degraded',
      supportedPaymentMethods: ['upi'],
    },
  ];
}

function failoverCandidates() {
  return [
    {
      gateway: 'fastpay',
      successCount: 90,
      totalCount: 100,
      p95LatencyMs: 100,
      costPercent: 1,
      fixedCostPaise: 0,
      health: 'healthy',
      supportedPaymentMethods: ['card'],
    },
    {
      gateway: 'slowpay',
      successCount: 80,
      totalCount: 100,
      p95LatencyMs: 200,
      costPercent: 2,
      fixedCostPaise: 0,
      health: 'degraded',
      supportedPaymentMethods: ['card'],
    },
  ];
}

describe('GatewayRouter scoring', () => {
  test('calculates known weighted score using the A3.2 formula', () => {
    const router = new GatewayRouter({
      weights: {
        success: 0.2,
        latency: 0.2,
        cost: 0.2,
        health: 0.2,
        fit: 0.2,
      },
    });

    expect(router.scoreGateway(candidates()[0], candidates(), {
      amountPaise: 10000,
      paymentMethod: 'card',
    })).toEqual({
      gateway: 'fastpay',
      score: 0.98,
      breakdown: {
        normalizedSuccessRate: 0.9,
        normalizedLatency: 0,
        normalizedCost: 0,
        healthScore: 1,
        fitScore: 1,
      },
    });
  });

  test('penalizes higher latency, higher cost, degraded health, and bad fit', () => {
    const router = new GatewayRouter({
      weights: {
        success: 0.2,
        latency: 0.2,
        cost: 0.2,
        health: 0.2,
        fit: 0.2,
      },
    });

    expect(router.scoreGateway(candidates()[1], candidates(), {
      amountPaise: 10000,
      paymentMethod: 'card',
    })).toEqual(expect.objectContaining({
      gateway: 'slowpay',
      score: 0.26,
      breakdown: expect.objectContaining({
        normalizedLatency: 1,
        normalizedCost: 1,
        healthScore: 0.5,
        fitScore: 0,
      }),
    }));
  });

  test('supports percent success_rate values from historical seed data', () => {
    const router = new GatewayRouter();
    const score = router.scoreGateway({
      gateway: 'razorpay',
      successRate: 98.5,
      p95LatencyMs: 320,
    }, [
      { gateway: 'razorpay', successRate: 98.5, p95LatencyMs: 320 },
      { gateway: 'payu', successRate: 89.2, p95LatencyMs: 950 },
    ], {
      amountPaise: 10000,
      paymentMethod: 'card',
    });

    expect(score.breakdown.normalizedSuccessRate).toBe(0.985);
  });

  test('ranks gateways by descending score', () => {
    const router = new GatewayRouter();
    const ranked = router.rankGateways(candidates(), {
      amountPaise: 10000,
      paymentMethod: 'card',
    });

    expect(ranked.map(item => item.gateway)).toEqual(['fastpay', 'slowpay']);
  });

  test('ranks UPI highest for UPI with A3.4-like midday data', () => {
    const router = new GatewayRouter();
    const ranked = router.rankGateways([
      { gateway: 'razorpay', successRate: 94.1, p95LatencyMs: 780 },
      { gateway: 'stripe', successRate: 97.5, p95LatencyMs: 420 },
      { gateway: 'payu', successRate: 89.2, p95LatencyMs: 950 },
      { gateway: 'upi', successRate: 98.0, p95LatencyMs: 350 },
    ], {
      amountPaise: 10000,
      paymentMethod: 'upi',
    });

    expect(ranked[0].gateway).toBe('upi');
  });

  test('uses custom weights from routing config', () => {
    const router = new GatewayRouter({
      weights: {
        success: 1,
        latency: 0,
        cost: 0,
        health: 0,
        fit: 0,
      },
    });

    const ranked = router.rankGateways(candidates(), {
      amountPaise: 10000,
      paymentMethod: 'card',
    });

    expect(ranked[0].gateway).toBe('fastpay');
    expect(ranked[0].score).toBe(0.9);
  });

  test('handles equal latency and cost ranges without dividing by zero', () => {
    const router = new GatewayRouter();
    const tied = [
      { gateway: 'a', successCount: 1, totalCount: 1, p95LatencyMs: 100, costPercent: 1, fixedCostPaise: 0, health: 'healthy', supportedPaymentMethods: ['card'] },
      { gateway: 'b', successCount: 1, totalCount: 1, p95LatencyMs: 100, costPercent: 1, fixedCostPaise: 0, health: 'healthy', supportedPaymentMethods: ['card'] },
    ];

    expect(router.scoreGateway(tied[0], tied, {
      amountPaise: 100,
      paymentMethod: 'card',
    }).breakdown).toEqual(expect.objectContaining({
      normalizedLatency: 0,
      normalizedCost: 0,
    }));
  });
});

describe('GatewayRouter failover', () => {
  test('routes to the next-best gateway when primary declines', async () => {
    const router = new GatewayRouter();
    const primary = {
      authorize: jest.fn().mockResolvedValue({ ok: false }),
    };
    const secondary = {
      authorize: jest.fn().mockResolvedValue({ ok: true, id: 'ok' }),
    };

    const result = await router.routeWithFailover({
      adapters: { fastpay: primary, slowpay: secondary },
      candidates: failoverCandidates(),
      operation: 'authorize',
      payload: { transactionId: 'txn-1' },
      amountPaise: 10000,
      paymentMethod: 'card',
    });

    expect(result.gateway).toBe('slowpay');
    expect(result.elapsedMs).toBeLessThan(2000);
    expect(result.attempts).toEqual([
      { gateway: 'fastpay', ok: false },
      { gateway: 'slowpay', ok: true },
    ]);
  });

  test('skips gateways with open circuit breakers', async () => {
    const breaker = new CircuitBreaker({ failureThreshold: 1 });
    breaker.recordFailure();
    const router = new GatewayRouter({
      circuitBreakers: {
        fastpay: breaker,
      },
    });

    const result = await router.routeWithFailover({
      adapters: {
        fastpay: { authorize: jest.fn() },
        slowpay: { authorize: jest.fn().mockResolvedValue({ ok: true }) },
      },
      candidates: failoverCandidates(),
      operation: 'authorize',
      amountPaise: 10000,
      paymentMethod: 'card',
    });

    expect(result.gateway).toBe('slowpay');
  });

  test('throws when every gateway fails', async () => {
    const router = new GatewayRouter();

    await expect(router.routeWithFailover({
      adapters: {
        fastpay: { authorize: jest.fn().mockRejectedValue(new Error('down')) },
        slowpay: { authorize: jest.fn().mockRejectedValue(new Error('down')) },
      },
      candidates: failoverCandidates(),
      operation: 'authorize',
      amountPaise: 10000,
      paymentMethod: 'card',
    })).rejects.toBeInstanceOf(GatewayError);
  });
});
