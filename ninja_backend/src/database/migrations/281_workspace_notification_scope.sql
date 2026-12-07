BEGIN;
ALTER TABLE team_notifications ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE team_notifications ADD CONSTRAINT team_notifications_workspace_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS team_notifications_workspace_idx ON team_notifications(team_id,workspace_instance_id,user_id,created_at DESC) WHERE deleted_at IS NULL;
UPDATE team_notifications n SET workspace_instance_id=e.id FROM workspace_entitlements e WHERE n.team_id=e.team_id AND n.workspace_instance_id IS NULL AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
COMMIT;
