BEGIN;
CREATE OR REPLACE FUNCTION enforce_aesthetic_appointment_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.aesthetic_location_id IS NOT NULL OR NEW.aesthetic_provider_id IS NOT NULL OR NEW.aesthetic_treatment_id IS NOT NULL THEN
  IF NOT EXISTS (SELECT 1 FROM workspace_entitlements e WHERE e.team_id=NEW.team_id AND e.id=NEW.workspace_instance_id AND e.workspace_id='aesthetic-wellness') THEN
   RAISE EXCEPTION 'Aesthetic appointment workspace required' USING ERRCODE='23514';
  END IF;
 END IF;
 IF (NEW.aesthetic_location_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aesthetic_locations x WHERE x.id=NEW.aesthetic_location_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id))
 OR (NEW.aesthetic_provider_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aesthetic_providers x WHERE x.id=NEW.aesthetic_provider_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id))
 OR (NEW.aesthetic_treatment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aesthetic_treatments x WHERE x.id=NEW.aesthetic_treatment_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id)) THEN
  RAISE EXCEPTION 'Aesthetic appointment reference scope mismatch' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS zz_aesthetic_appointment_scope ON appointments;
CREATE TRIGGER zz_aesthetic_appointment_scope BEFORE INSERT OR UPDATE OF team_id,workspace_instance_id,aesthetic_location_id,aesthetic_provider_id,aesthetic_treatment_id ON appointments FOR EACH ROW EXECUTE FUNCTION enforce_aesthetic_appointment_scope();
COMMIT;
