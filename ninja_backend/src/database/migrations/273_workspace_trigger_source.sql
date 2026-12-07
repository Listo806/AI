BEGIN;
ALTER TABLE workspace_priority_trigger_history ADD COLUMN IF NOT EXISTS source_triggered_at timestamptz;
COMMIT;
