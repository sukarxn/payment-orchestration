CREATE TABLE transaction_state_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  from_state VARCHAR(50),
  to_state VARCHAR(50) NOT NULL,
  event VARCHAR(100) NOT NULL,
  gateway_reference VARCHAR(255),
  gateway_response JSONB,
  metadata JSONB,
  created_by VARCHAR(100),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_state_log_transaction_id ON transaction_state_log(transaction_id);
CREATE INDEX idx_state_log_created_at ON transaction_state_log(created_at DESC);
