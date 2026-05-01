CREATE TABLE gateway_health_metrics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  gateway VARCHAR(50) NOT NULL,
  success_rate NUMERIC(5, 2) NOT NULL,
  p95_latency_ms INTEGER NOT NULL,
  total_transactions INTEGER NOT NULL,
  recorded_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_health_metrics_gateway ON gateway_health_metrics(gateway);
CREATE INDEX idx_health_metrics_recorded_at ON gateway_health_metrics(recorded_at DESC);
