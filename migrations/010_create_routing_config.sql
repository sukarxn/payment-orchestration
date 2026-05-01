CREATE TABLE routing_config (
  config_key VARCHAR(255) PRIMARY KEY,
  weights JSONB NOT NULL,
  thresholds JSONB,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
