BEGIN;
-- Only unambiguous legacy ownership is backfilled; ambiguous rows remain untouched.
ALTER TABLE aesthetic_locations ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_locations a SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE a.team_id=e.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL
AND e.workspace_id='aesthetic-wellness' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id=e.workspace_id AND x.id<>e.id);
ALTER TABLE aesthetic_locations ADD CONSTRAINT aesthetic_locations_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS aesthetic_locations_instance_idx ON aesthetic_locations(team_id,workspace_instance_id);
ALTER TABLE aesthetic_providers ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_providers a SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE a.team_id=e.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL
AND e.workspace_id='aesthetic-wellness' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id=e.workspace_id AND x.id<>e.id);
ALTER TABLE aesthetic_providers ADD CONSTRAINT aesthetic_providers_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS aesthetic_providers_instance_idx ON aesthetic_providers(team_id,workspace_instance_id);
ALTER TABLE aesthetic_treatments ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_treatments a SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE a.team_id=e.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL
AND e.workspace_id='aesthetic-wellness' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id=e.workspace_id AND x.id<>e.id);
ALTER TABLE aesthetic_treatments ADD CONSTRAINT aesthetic_treatments_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS aesthetic_treatments_instance_idx ON aesthetic_treatments(team_id,workspace_instance_id);
ALTER TABLE aesthetic_treatment_records ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_treatment_records a SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE a.team_id=e.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL
AND e.workspace_id='aesthetic-wellness' AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.workspace_id=e.workspace_id AND x.id<>e.id);
ALTER TABLE aesthetic_treatment_records ADD CONSTRAINT aesthetic_treatment_records_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS aesthetic_treatment_records_instance_idx ON aesthetic_treatment_records(team_id,workspace_instance_id);
COMMIT;
