CREATE TABLE gateway_config (
  gateway_name VARCHAR(50) PRIMARY KEY,
  credentials JSONB NOT NULL,
  is_active BOOLEAN DEFAULT true,
  feature_flags JSONB,
  updated_at TIMESTAMPTZ DEFAULT NOW()
);
