BEGIN;
CREATE TABLE aesthetic_instance_setup_configs (LIKE workspace_ai_setup_configs INCLUDING DEFAULTS INCLUDING CONSTRAINTS);
ALTER TABLE aesthetic_instance_setup_configs ADD COLUMN workspace_instance_id uuid NOT NULL,
 ADD PRIMARY KEY(team_id,workspace_instance_id),
 ADD FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT,
 ADD CHECK(workspace_id='aesthetic-wellness');
INSERT INTO aesthetic_instance_setup_configs
SELECT s.*, e.id FROM workspace_ai_setup_configs s
JOIN workspace_entitlements e ON e.team_id=s.team_id AND e.workspace_id=s.workspace_id AND e.status='active'
WHERE s.workspace_id='aesthetic-wellness' AND NOT EXISTS (
 SELECT 1 FROM workspace_entitlements other WHERE other.team_id=e.team_id AND other.workspace_id=e.workspace_id AND other.id<>e.id
);
COMMIT;
