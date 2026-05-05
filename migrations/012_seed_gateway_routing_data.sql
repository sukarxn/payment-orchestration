INSERT INTO routing_config (config_key, weights, thresholds)
VALUES (
  'default',
  '{"success": 0.35, "latency": 0.2, "cost": 0.2, "health": 0.15, "fit": 0.1}'::jsonb,
  '{
    "failoverTimeoutMs": 2000,
    "gateways": {
      "razorpay": {
        "costPercent": 2.0,
        "fixedCostPaise": 200,
        "health": "healthy",
        "supportedPaymentMethods": ["card", "netbanking", "upi", "wallet"]
      },
      "stripe": {
        "costPercent": 2.5,
        "fixedCostPaise": 300,
        "health": "healthy",
        "supportedPaymentMethods": ["card", "wallet"]
      },
      "payu": {
        "costPercent": 1.8,
        "fixedCostPaise": 150,
        "health": "healthy",
        "supportedPaymentMethods": ["card", "netbanking", "upi", "wallet"]
      },
      "upi": {
        "costPercent": 0.0,
        "fixedCostPaise": 0,
        "health": "healthy",
        "supportedPaymentMethods": ["upi"]
      }
    }
  }'::jsonb
)
ON CONFLICT (config_key)
DO UPDATE SET
  weights = EXCLUDED.weights,
  thresholds = EXCLUDED.thresholds,
  updated_at = NOW();

INSERT INTO gateway_health_metrics (gateway, success_rate, p95_latency_ms, total_transactions, recorded_at)
VALUES
  ('razorpay', 98.5, 320, 4200, '2026-05-05T00:00:00Z'),
  ('razorpay', 97.2, 450, 18500, '2026-05-05T06:00:00Z'),
  ('razorpay', 94.1, 780, 32000, '2026-05-05T12:00:00Z'),
  ('razorpay', 96.8, 520, 25300, '2026-05-05T18:00:00Z'),
  ('stripe', 99.1, 280, 3800, '2026-05-05T00:00:00Z'),
  ('stripe', 98.8, 310, 15200, '2026-05-05T06:00:00Z'),
  ('stripe', 97.5, 420, 28500, '2026-05-05T12:00:00Z'),
  ('stripe', 98.2, 350, 22100, '2026-05-05T18:00:00Z'),
  ('payu', 96.0, 400, 2100, '2026-05-05T00:00:00Z'),
  ('payu', 93.5, 620, 9800, '2026-05-05T06:00:00Z'),
  ('payu', 89.2, 950, 15500, '2026-05-05T12:00:00Z'),
  ('payu', 91.8, 750, 12200, '2026-05-05T18:00:00Z'),
  ('upi', 99.5, 180, 5600, '2026-05-05T00:00:00Z'),
  ('upi', 99.2, 210, 22000, '2026-05-05T06:00:00Z'),
  ('upi', 98.0, 350, 38000, '2026-05-05T12:00:00Z'),
  ('upi', 98.8, 250, 30500, '2026-05-05T18:00:00Z');
