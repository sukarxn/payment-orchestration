-- Migration 013: Update idempotency_keys table to match A4.2 specification
-- This migration ensures the idempotency keys table has proper constraints,
-- indexes, and defaults for production use.

-- If the table doesn't exist yet, create it with full spec
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key VARCHAR(255) PRIMARY KEY,
  request_hash VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'PROCESSING' CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED')),
  response_code INTEGER,
  response_body JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW() + INTERVAL '24 hours'
);

-- If the table exists, ensure columns match spec
-- Add updated_at if it doesn't exist
ALTER TABLE idempotency_keys ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

-- Update the status column default and add CHECK constraint if not exists
ALTER TABLE idempotency_keys 
  DROP CONSTRAINT IF EXISTS idempotency_keys_status_check;

ALTER TABLE idempotency_keys 
  ADD CONSTRAINT idempotency_keys_status_check 
  CHECK (status IN ('PROCESSING', 'COMPLETED', 'FAILED'));

-- Update default for expires_at (for new rows)
-- Note: Can't alter existing column defaults in a way that affects old rows,
-- so we just ensure it's set for new inserts
ALTER TABLE idempotency_keys 
  ALTER COLUMN expires_at SET DEFAULT (NOW() + INTERVAL '24 hours');

-- Drop old index if it exists and create the optimized one from A4.2
DROP INDEX IF EXISTS idx_idempotency_keys_expires_at;

-- Create the optimized index that only indexes non-completed keys
-- This reduces index size since completed keys don't need cleanup
CREATE INDEX IF NOT EXISTS idx_idempotency_expires ON idempotency_keys(expires_at)
WHERE status != 'COMPLETED';

-- Create additional indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_idempotency_status ON idempotency_keys(status)
WHERE expires_at > NOW();

-- Add comment for documentation
COMMENT ON TABLE idempotency_keys IS 
  'Idempotency key storage for payment request deduplication. 
   Implements A4.1 locking strategy with atomic lock acquisition.
   Keys expire after 24 hours and should be cleaned up via background job.';

COMMENT ON COLUMN idempotency_keys.key IS 'Client-generated UUID v4 for request deduplication';
COMMENT ON COLUMN idempotency_keys.request_hash IS 'SHA-256 hash of request payload for integrity verification';
COMMENT ON COLUMN idempotency_keys.status IS 'Processing state: PROCESSING (in-flight), COMPLETED (cached), FAILED (allow retry)';
COMMENT ON COLUMN idempotency_keys.expires_at IS 'Key expiry time (24 hours after creation). Eligible for cleanup after this time.';
