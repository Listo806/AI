BEGIN;
CREATE TABLE IF NOT EXISTS workspace_ai_execution_ledger (
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 request_hash text NOT NULL,
 execution_id uuid NOT NULL UNIQUE,
 status text NOT NULL CHECK(status IN ('processing','response_ready','completed','failed')),
 unlimited boolean NOT NULL,
 response jsonb,
 updated_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(team_id,workspace_instance_id,user_id,request_hash),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
COMMIT;
