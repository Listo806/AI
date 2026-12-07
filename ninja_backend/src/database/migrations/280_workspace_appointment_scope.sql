BEGIN;
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE appointments ADD CONSTRAINT appointments_workspace_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
CREATE INDEX IF NOT EXISTS appointments_workspace_start_idx ON appointments(team_id,workspace_instance_id,start_at);
UPDATE appointments a SET workspace_instance_id=e.id FROM workspace_entitlements e
WHERE a.team_id=e.team_id AND a.workspace_instance_id IS NULL AND e.status='active'
AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id)
AND (a.lead_id IS NULL OR EXISTS (SELECT 1 FROM leads l WHERE l.id=a.lead_id AND l.team_id=a.team_id AND l.workspace_instance_id=e.id))
AND (a.contact_id IS NULL OR EXISTS (SELECT 1 FROM contacts c WHERE c.id=a.contact_id AND c.team_id=a.team_id AND c.workspace_instance_id=e.id))
AND (a.property_id IS NULL OR EXISTS (SELECT 1 FROM properties p WHERE p.id=a.property_id AND p.team_id=a.team_id AND p.workspace_instance_id=e.id));
CREATE OR REPLACE FUNCTION enforce_appointment_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.workspace_instance_id IS NULL THEN
   SELECT e.id INTO NEW.workspace_instance_id FROM workspace_entitlements e WHERE e.team_id=NEW.team_id AND e.status='active' AND NOT EXISTS (SELECT 1 FROM workspace_entitlements x WHERE x.team_id=e.team_id AND x.id<>e.id);
 END IF;
 IF NEW.workspace_instance_id IS NULL THEN RAISE EXCEPTION 'Appointment workspace required' USING ERRCODE='23514'; END IF;
 IF (NEW.lead_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id=NEW.lead_id AND l.team_id=NEW.team_id AND l.workspace_instance_id=NEW.workspace_instance_id))
 OR (NEW.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id=NEW.contact_id AND c.team_id=NEW.team_id AND c.workspace_instance_id=NEW.workspace_instance_id))
 OR (NEW.property_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM properties p WHERE p.id=NEW.property_id AND p.team_id=NEW.team_id AND p.workspace_instance_id=NEW.workspace_instance_id)) THEN
 RAISE EXCEPTION 'Appointment CRM link scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER appointment_workspace_scope BEFORE INSERT OR UPDATE OF team_id,workspace_instance_id,lead_id,contact_id,property_id ON appointments FOR EACH ROW EXECUTE FUNCTION enforce_appointment_workspace();
COMMIT;
