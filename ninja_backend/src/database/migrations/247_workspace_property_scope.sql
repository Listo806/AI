BEGIN;
ALTER TABLE properties ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE properties ADD CONSTRAINT properties_instance_account_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE properties ADD CONSTRAINT properties_instance_team_required CHECK (workspace_instance_id IS NULL OR team_id IS NOT NULL) NOT VALID;
CREATE INDEX IF NOT EXISTS idx_properties_instance_scope ON properties(team_id,workspace_instance_id);
-- Only backfill accounts with exactly one historical entitlement, which is active.
UPDATE properties p SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE p.team_id=e.team_id AND p.workspace_instance_id IS NULL AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements other WHERE other.team_id=e.team_id AND other.id<>e.id);
-- Legacy writers may continue for single-workspace accounts. Never infer from UI selection.
CREATE OR REPLACE FUNCTION property_default_instance_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.workspace_instance_id IS NULL AND NEW.team_id IS NOT NULL THEN
  SELECT e.id INTO NEW.workspace_instance_id FROM workspace_entitlements e WHERE e.team_id=NEW.team_id AND e.status='active'
  AND NOT EXISTS (SELECT 1 FROM workspace_entitlements other WHERE other.team_id=e.team_id AND other.id<>e.id);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER property_default_instance_scope BEFORE INSERT ON properties FOR EACH ROW EXECUTE FUNCTION property_default_instance_scope();
COMMIT;
