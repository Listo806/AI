BEGIN;
CREATE TABLE IF NOT EXISTS workspace_lead_ai_cache (
 team_id uuid NOT NULL,
 workspace_instance_id uuid NOT NULL,
 lead_id uuid NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 fingerprint text NOT NULL,
 analysis jsonb NOT NULL,
 expires_at timestamptz NOT NULL,
 PRIMARY KEY(team_id,workspace_instance_id,lead_id,user_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS workspace_lead_ai_cache_expiry_idx ON workspace_lead_ai_cache(expires_at);
COMMIT;
