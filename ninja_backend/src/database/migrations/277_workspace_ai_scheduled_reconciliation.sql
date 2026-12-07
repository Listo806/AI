BEGIN;
ALTER TABLE workspace_ai_execution_ledger ADD COLUMN IF NOT EXISTS last_reconciled_at timestamptz;
ALTER TABLE workspace_ai_execution_ledger ADD COLUMN IF NOT EXISTS reconciliation_state text CHECK (reconciliation_state IN ('recorded','missing','conflict','response_missing'));
CREATE INDEX IF NOT EXISTS workspace_ai_reconciliation_pending_idx ON workspace_ai_execution_ledger(last_reconciled_at ASC NULLS FIRST,updated_at) WHERE status='response_ready';
COMMIT;
