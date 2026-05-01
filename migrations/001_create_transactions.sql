CREATE TABLE transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id VARCHAR(255) NOT NULL,
  merchant_order_id VARCHAR(255) NOT NULL,
  amount_paise BIGINT NOT NULL,
  currency VARCHAR(3) NOT NULL DEFAULT 'INR',
  state VARCHAR(50) NOT NULL DEFAULT 'CREATED',
  payment_method VARCHAR(50),
  gateway_reference VARCHAR(255),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE(merchant_id, merchant_order_id)
);

CREATE INDEX idx_transactions_merchant_id ON transactions(merchant_id);
CREATE INDEX idx_transactions_state ON transactions(state);
CREATE INDEX idx_transactions_created_at ON transactions(created_at DESC);
