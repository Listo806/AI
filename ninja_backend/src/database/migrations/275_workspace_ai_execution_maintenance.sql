BEGIN;
ALTER TABLE workspace_ai_execution_ledger ADD COLUMN IF NOT EXISTS failure_reason text;
CREATE INDEX IF NOT EXISTS workspace_ai_execution_maintenance_idx ON workspace_ai_execution_ledger(status,updated_at) WHERE status IN ('processing','completed');
COMMIT;
