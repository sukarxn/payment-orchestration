-- Migration: Create webhook_queue table for out-of-order webhook handling
-- Purpose: Queue webhooks that arrive before transaction is created in the system
-- Pattern: Race condition where webhook arrives before API response is sent to client

CREATE TABLE IF NOT EXISTS webhook_queue (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  
  -- Gateway and event info
  gateway VARCHAR(50) NOT NULL,
  event_id VARCHAR(255) NOT NULL,
  event_type VARCHAR(100) NOT NULL,
  payload JSONB NOT NULL,
  
  -- Lookup info (initially NULL, filled when transaction is found)
  gateway_reference VARCHAR(255),
  
  -- Retry tracking
  attempt_count INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 3,
  last_error_code VARCHAR(50),
  last_error_message TEXT,
  
  -- Status tracking
  status VARCHAR(20) NOT NULL DEFAULT 'QUEUED', -- QUEUED, PROCESSING, PROCESSED, FAILED, EXPIRED
  processed_transaction_id UUID,
  
  -- Timestamps
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
  processed_at TIMESTAMP WITH TIME ZONE,
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT (CURRENT_TIMESTAMP + INTERVAL '5 minutes'),
  
  -- Constraints
  CONSTRAINT webhook_queue_unique_event UNIQUE (gateway, event_id),
  CONSTRAINT valid_status CHECK (status IN ('QUEUED', 'PROCESSING', 'PROCESSED', 'FAILED', 'EXPIRED')),
  CONSTRAINT attempt_count_non_negative CHECK (attempt_count >= 0)
);

-- Index for: Find queued webhooks for a transaction_id (when replaying)
CREATE INDEX IF NOT EXISTS idx_webhook_queue_transaction_id 
  ON webhook_queue(processed_transaction_id) 
  WHERE status = 'QUEUED';

-- Index for: Find expired webhooks (for cleanup)
CREATE INDEX IF NOT EXISTS idx_webhook_queue_expires_at 
  ON webhook_queue(expires_at) 
  WHERE status IN ('QUEUED', 'PROCESSING');

-- Index for: Find webhooks by gateway_reference (when looking up after transaction created)
CREATE INDEX IF NOT EXISTS idx_webhook_queue_gateway_ref 
  ON webhook_queue(gateway, gateway_reference) 
  WHERE status = 'QUEUED';

-- Index for: Find webhooks by status (for monitoring)
CREATE INDEX IF NOT EXISTS idx_webhook_queue_status 
  ON webhook_queue(status, created_at DESC);

-- Comments
COMMENT ON TABLE webhook_queue IS 'Queues webhooks that arrive before the corresponding transaction exists in the system. Used for handling race conditions in webhook delivery.';

COMMENT ON COLUMN webhook_queue.gateway_reference IS 'Payment gateway transaction ID (e.g., pay_xxx for Razorpay). Populated after transaction found in database.';

COMMENT ON COLUMN webhook_queue.status IS 'QUEUED: waiting to be processed, PROCESSING: currently being replayed, PROCESSED: successfully applied, FAILED: exceeded max attempts, EXPIRED: TTL exceeded';

COMMENT ON COLUMN webhook_queue.expires_at IS 'Default 5 minutes - webhooks older than this are eligible for cleanup. Prevents unbounded queue growth.';
