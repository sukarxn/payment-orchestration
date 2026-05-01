CREATE TABLE reconciliation_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id VARCHAR(255) NOT NULL,
  transaction_id UUID NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
  discrepancy_type VARCHAR(100),
  details JSONB,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX idx_reconciliation_log_transaction_id ON reconciliation_log(transaction_id);
CREATE INDEX idx_reconciliation_log_run_id ON reconciliation_log(run_id);
CREATE INDEX idx_reconciliation_log_created_at ON reconciliation_log(created_at DESC);
