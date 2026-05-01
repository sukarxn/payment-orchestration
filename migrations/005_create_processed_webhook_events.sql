CREATE TABLE processed_webhook_events (
  gateway VARCHAR(50) NOT NULL,
  event_id VARCHAR(255) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  payload_hash VARCHAR(64) NOT NULL,
  transaction_id UUID REFERENCES transactions(id) ON DELETE SET NULL,
  processed_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (gateway, event_id)
);

CREATE INDEX idx_webhook_events_transaction_id ON processed_webhook_events(transaction_id);
CREATE INDEX idx_webhook_events_processed_at ON processed_webhook_events(processed_at DESC);
