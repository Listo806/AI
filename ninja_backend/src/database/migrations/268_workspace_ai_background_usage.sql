BEGIN;
ALTER TABLE workspace_ai_usage_events ALTER COLUMN user_id DROP NOT NULL;
COMMIT;
