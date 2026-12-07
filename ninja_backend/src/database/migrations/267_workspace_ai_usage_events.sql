BEGIN;
CREATE TABLE IF NOT EXISTS workspace_ai_usage_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id),
 action text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id)
);
CREATE INDEX IF NOT EXISTS workspace_ai_usage_events_scope_idx ON workspace_ai_usage_events(team_id,workspace_instance_id,created_at);
COMMIT;
