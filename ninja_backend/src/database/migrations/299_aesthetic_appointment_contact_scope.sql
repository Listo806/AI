BEGIN;
-- Keep existing rows intact; reject new or changed cross-instance links.
CREATE OR REPLACE FUNCTION enforce_aesthetic_appointment_contact_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF EXISTS (SELECT 1 FROM workspace_entitlements e WHERE e.team_id=NEW.team_id AND e.id=NEW.workspace_instance_id AND e.workspace_id='aesthetic-wellness') THEN
  IF NEW.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id=NEW.contact_id AND c.team_id=NEW.team_id AND c.workspace_instance_id=NEW.workspace_instance_id) THEN
   RAISE EXCEPTION 'Aesthetic appointment contact scope mismatch' USING ERRCODE='23514';
  END IF;
  IF NEW.lead_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads l WHERE l.id=NEW.lead_id AND l.team_id=NEW.team_id AND l.workspace_instance_id=NEW.workspace_instance_id) THEN
   RAISE EXCEPTION 'Aesthetic appointment lead scope mismatch' USING ERRCODE='23514';
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_aesthetic_appointment_contact_scope ON appointments;
CREATE TRIGGER zz_aesthetic_appointment_contact_scope BEFORE INSERT OR UPDATE OF team_id,workspace_instance_id,contact_id,lead_id ON appointments FOR EACH ROW EXECUTE FUNCTION enforce_aesthetic_appointment_contact_scope();
COMMIT;
