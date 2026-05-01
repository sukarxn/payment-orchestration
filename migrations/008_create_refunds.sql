CREATE TABLE refunds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  amount_paise BIGINT NOT NULL,
  state VARCHAR(50) NOT NULL DEFAULT 'INITIATED',
  gateway_refund_id VARCHAR(255),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_refunds_transaction_id ON refunds(transaction_id);
CREATE INDEX idx_refunds_state ON refunds(state);
CREATE INDEX idx_refunds_created_at ON refunds(created_at DESC);
