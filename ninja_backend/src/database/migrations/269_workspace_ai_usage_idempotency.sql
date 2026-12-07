BEGIN;
ALTER TABLE workspace_ai_usage_events ADD COLUMN IF NOT EXISTS event_key text;
CREATE UNIQUE INDEX IF NOT EXISTS workspace_ai_usage_event_key_unique ON workspace_ai_usage_events(team_id,workspace_instance_id,action,event_key) WHERE event_key IS NOT NULL;
COMMIT;
