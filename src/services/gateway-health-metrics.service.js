class GatewayHealthMetricsService {
  constructor({ windowSize = 100 } = {}) {
    this.windowSize = windowSize;
    this.eventsByGateway = new Map();
  }

  record(gateway, { success, latencyMs }) {
    const events = this.eventsByGateway.get(gateway) || [];

    events.push({
      success: Boolean(success),
      latencyMs: Number(latencyMs),
    });

    while (events.length > this.windowSize) {
      events.shift();
    }

    this.eventsByGateway.set(gateway, events);
  }

  getMetrics(gateway) {
    const events = this.eventsByGateway.get(gateway) || [];
    const totalCount = events.length;
    const successCount = events.filter(event => event.success).length;
    const latencies = events
      .map(event => event.latencyMs)
      .filter(latency => Number.isFinite(latency))
      .sort((a, b) => a - b);

    return {
      gateway,
      successCount,
      totalCount,
      successRate: totalCount === 0 ? 0 : successCount / totalCount,
      p95LatencyMs: percentile(latencies, 95),
    };
  }

  snapshot() {
    return Array.from(this.eventsByGateway.keys()).map(gateway => this.getMetrics(gateway));
  }
}

function percentile(values, percentileValue) {
  if (values.length === 0) {
    return 0;
  }

  const rank = Math.ceil((percentileValue / 100) * values.length) - 1;
  return values[Math.max(0, Math.min(rank, values.length - 1))];
}

module.exports = GatewayHealthMetricsService;
