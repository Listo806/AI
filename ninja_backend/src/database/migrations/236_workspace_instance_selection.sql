BEGIN;
CREATE UNIQUE INDEX IF NOT EXISTS workspace_entitlements_account_instance_uidx ON workspace_entitlements(team_id,id);
CREATE TABLE IF NOT EXISTS workspace_instance_members (
 team_id UUID NOT NULL, workspace_instance_id UUID NOT NULL, user_id UUID NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
 PRIMARY KEY(team_id,workspace_instance_id,user_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS workspace_instance_selection (
 team_id UUID NOT NULL, user_id UUID NOT NULL, workspace_instance_id UUID NOT NULL,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(team_id,user_id),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE
);
COMMIT;
