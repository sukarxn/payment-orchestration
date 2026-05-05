const GatewayHealthMetricsService = require('../../../src/services/gateway-health-metrics.service');

describe('GatewayHealthMetricsService', () => {
  test('returns empty metrics before events are recorded', () => {
    const service = new GatewayHealthMetricsService();

    expect(service.getMetrics('razorpay')).toEqual({
      gateway: 'razorpay',
      successCount: 0,
      totalCount: 0,
      successRate: 0,
      p95LatencyMs: 0,
    });
  });

  test('tracks success rate across the sliding window', () => {
    const service = new GatewayHealthMetricsService({ windowSize: 3 });

    service.record('stripe', { success: true, latencyMs: 100 });
    service.record('stripe', { success: false, latencyMs: 200 });
    service.record('stripe', { success: true, latencyMs: 300 });

    expect(service.getMetrics('stripe')).toEqual(expect.objectContaining({
      successCount: 2,
      totalCount: 3,
      successRate: 2 / 3,
    }));
  });

  test('drops old events when the sliding window is full', () => {
    const service = new GatewayHealthMetricsService({ windowSize: 2 });

    service.record('payu', { success: false, latencyMs: 100 });
    service.record('payu', { success: true, latencyMs: 200 });
    service.record('payu', { success: true, latencyMs: 300 });

    expect(service.getMetrics('payu')).toEqual(expect.objectContaining({
      successCount: 2,
      totalCount: 2,
      successRate: 1,
    }));
  });

  test('calculates p95 latency from recorded events', () => {
    const service = new GatewayHealthMetricsService();

    for (const latencyMs of [100, 200, 300, 400, 500]) {
      service.record('upi', { success: true, latencyMs });
    }

    expect(service.getMetrics('upi').p95LatencyMs).toBe(500);
  });

  test('returns snapshots for all tracked gateways', () => {
    const service = new GatewayHealthMetricsService();

    service.record('razorpay', { success: true, latencyMs: 300 });
    service.record('upi', { success: true, latencyMs: 150 });

    expect(service.snapshot()).toEqual(expect.arrayContaining([
      expect.objectContaining({ gateway: 'razorpay' }),
      expect.objectContaining({ gateway: 'upi' }),
    ]));
  });
});
