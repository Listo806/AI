BEGIN;
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS workspace_id varchar(64);

        CREATE TABLE IF NOT EXISTS aesthetic_client_profiles(
          contact_id uuid PRIMARY KEY,
          team_id uuid NOT NULL,
          workspace_id varchar(64) NOT NULL DEFAULT 'aesthetic-wellness',
          date_of_birth date,
          preferred_contact varchar(32),
          referral_source varchar(160),
          provider_id uuid REFERENCES aesthetic_providers(id) ON DELETE SET NULL,
          treatment_interest text,
          preferences jsonb NOT NULL DEFAULT '[]'::jsonb,
          alerts jsonb NOT NULL DEFAULT '[]'::jsonb,
          internal_notes text,
          follow_up_required boolean NOT NULL DEFAULT false,
          archived_at timestamptz,
          created_at timestamptz NOT NULL DEFAULT now(),
          updated_at timestamptz NOT NULL DEFAULT now()
        );
CREATE INDEX IF NOT EXISTS idx_aw_client_profiles_team ON aesthetic_client_profiles(team_id,workspace_id,archived_at);

        CREATE TABLE IF NOT EXISTS aesthetic_client_audit(
          id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
          team_id uuid NOT NULL,
          workspace_id varchar(64) NOT NULL DEFAULT 'aesthetic-wellness',
          contact_id uuid NOT NULL,
          user_id uuid,
          action varchar(80) NOT NULL,
          details jsonb NOT NULL DEFAULT '{}'::jsonb,
          created_at timestamptz NOT NULL DEFAULT now()
        );
CREATE INDEX IF NOT EXISTS idx_aw_client_audit_contact ON aesthetic_client_audit(team_id,contact_id,created_at DESC);
ALTER TABLE aesthetic_client_profiles ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_client_profiles a SET workspace_instance_id=c.workspace_instance_id FROM contacts c JOIN workspace_entitlements e ON e.id=c.workspace_instance_id AND e.team_id=c.team_id AND e.workspace_id='aesthetic-wellness' WHERE a.contact_id=c.id AND a.team_id=c.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL;
CREATE INDEX IF NOT EXISTS aesthetic_client_profiles_instance_idx ON aesthetic_client_profiles(team_id,workspace_instance_id,contact_id);
ALTER TABLE aesthetic_client_profiles ADD CONSTRAINT aesthetic_client_profiles_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
ALTER TABLE aesthetic_client_audit ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
UPDATE aesthetic_client_audit a SET workspace_instance_id=c.workspace_instance_id FROM contacts c JOIN workspace_entitlements e ON e.id=c.workspace_instance_id AND e.team_id=c.team_id AND e.workspace_id='aesthetic-wellness' WHERE a.contact_id=c.id AND a.team_id=c.team_id AND a.workspace_id='aesthetic-wellness' AND a.workspace_instance_id IS NULL;
CREATE INDEX IF NOT EXISTS aesthetic_client_audit_instance_idx ON aesthetic_client_audit(team_id,workspace_instance_id,contact_id);
ALTER TABLE aesthetic_client_audit ADD CONSTRAINT aesthetic_client_audit_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) NOT VALID;
-- Reject mismatched links on new or changed rows. Existing unresolved rows are retained.
CREATE OR REPLACE FUNCTION enforce_aesthetic_client_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.workspace_instance_id IS NULL OR NOT EXISTS (SELECT 1 FROM contacts c WHERE c.id=NEW.contact_id AND c.team_id=NEW.team_id AND c.workspace_instance_id=NEW.workspace_instance_id) THEN
 RAISE EXCEPTION 'Aesthetic client scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aesthetic_client_profiles_scope BEFORE INSERT OR UPDATE ON aesthetic_client_profiles FOR EACH ROW EXECUTE FUNCTION enforce_aesthetic_client_scope();
CREATE TRIGGER aesthetic_client_audit_scope BEFORE INSERT OR UPDATE ON aesthetic_client_audit FOR EACH ROW EXECUTE FUNCTION enforce_aesthetic_client_scope();
CREATE OR REPLACE FUNCTION enforce_aesthetic_record_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.workspace_instance_id IS NULL OR NOT EXISTS (SELECT 1 FROM workspace_entitlements e WHERE e.id=NEW.workspace_instance_id AND e.team_id=NEW.team_id AND e.workspace_id='aesthetic-wellness') THEN RAISE EXCEPTION 'Aesthetic record workspace required' USING ERRCODE='23514'; END IF;
 IF NEW.contact_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contacts x WHERE x.id=NEW.contact_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id) THEN RAISE EXCEPTION 'Aesthetic record contact_id scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.provider_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aesthetic_providers x WHERE x.id=NEW.provider_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id) THEN RAISE EXCEPTION 'Aesthetic record provider_id scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.treatment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM aesthetic_treatments x WHERE x.id=NEW.treatment_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id) THEN RAISE EXCEPTION 'Aesthetic record treatment_id scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.appointment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM appointments x WHERE x.id=NEW.appointment_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id) THEN RAISE EXCEPTION 'Aesthetic record appointment_id scope mismatch' USING ERRCODE='23514'; END IF;
 IF NEW.lead_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM leads x WHERE x.id=NEW.lead_id AND x.team_id=NEW.team_id AND x.workspace_instance_id=NEW.workspace_instance_id) THEN RAISE EXCEPTION 'Aesthetic record lead_id scope mismatch' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER aesthetic_record_scope BEFORE INSERT OR UPDATE ON aesthetic_treatment_records FOR EACH ROW EXECUTE FUNCTION enforce_aesthetic_record_scope();
COMMIT;
