CREATE TABLE gateway_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  gateway VARCHAR(50) NOT NULL,
  score NUMERIC(5, 2) NOT NULL,
  score_breakdown JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_gateway_routes_transaction_id ON gateway_routes(transaction_id);
CREATE INDEX idx_gateway_routes_gateway ON gateway_routes(gateway);
