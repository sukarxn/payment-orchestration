-- A4.2 Database Schema for Idempotency
-- Implements atomic locking strategy with request deduplication and automatic expiry

CREATE TABLE idempotency_keys (
  key VARCHAR(255) PRIMARY KEY,
  request_hash VARCHAR(64) NOT NULL COMMENT 'SHA-256 hash of request body for integrity verification',
  status VARCHAR(20) NOT NULL DEFAULT 'PROCESSING' 
    CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED'))
    COMMENT 'Processing state: PROCESSING (in-flight), COMPLETED (cached), FAILED (allow retry)',
  response_code INTEGER COMMENT 'HTTP status code of original response',
  response_body JSONB COMMENT 'Cached response payload for replay',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW() COMMENT 'Request creation timestamp',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW() COMMENT 'Last update timestamp',
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '24 hours')
    COMMENT 'Automatic expiry after 24 hours (eligible for cleanup)'
);

-- Optimized index that only indexes non-completed keys
-- Completed keys don't need to be cleaned up, so excluding them reduces index size
CREATE INDEX idx_idempotency_expires ON idempotency_keys(expires_at)
WHERE status != 'COMPLETED';

-- Additional index for status lookups
CREATE INDEX idx_idempotency_status ON idempotency_keys(status)
WHERE expires_at > NOW();

-- Table documentation
COMMENT ON TABLE idempotency_keys IS 
  'Idempotency key storage for payment request deduplication. 
   Implements A4.1 atomic locking strategy with request hashing and response caching.
   Background job should clean up expired keys: DELETE FROM idempotency_keys WHERE expires_at < NOW();';
