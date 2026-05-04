ALTER TABLE transaction_state_log
  ALTER COLUMN to_state DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'APPLIED',
  ADD COLUMN IF NOT EXISTS actor VARCHAR(50),
  ADD COLUMN IF NOT EXISTS error_code VARCHAR(100),
  ADD COLUMN IF NOT EXISTS error_message TEXT,
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(255);

CREATE UNIQUE INDEX IF NOT EXISTS idx_state_log_applied_transition_once
  ON transaction_state_log(transaction_id, from_state, event)
  WHERE status = 'APPLIED';

CREATE INDEX IF NOT EXISTS idx_state_log_transaction_status_created_at
  ON transaction_state_log(transaction_id, status, created_at DESC);
