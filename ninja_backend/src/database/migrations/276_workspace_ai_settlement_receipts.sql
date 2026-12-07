BEGIN;
CREATE TABLE IF NOT EXISTS workspace_ai_settlement_receipts (
 team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 action text NOT NULL, event_key text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(team_id,workspace_instance_id,user_id,action,event_key),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
COMMIT;
