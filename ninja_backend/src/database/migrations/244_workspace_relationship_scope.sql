BEGIN;
-- Existing ambiguous rows are not reassigned. New links must match exactly.
CREATE OR REPLACE FUNCTION enforce_crm_lead_link_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.lead_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM leads l WHERE l.id=NEW.lead_id
      AND l.team_id IS NOT DISTINCT FROM NEW.team_id
      AND l.workspace_instance_id IS NOT DISTINCT FROM NEW.workspace_instance_id
  ) THEN
    RAISE EXCEPTION 'CRM lead link scope mismatch' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS deals_lead_link_scope ON deals;
CREATE TRIGGER deals_lead_link_scope BEFORE INSERT OR UPDATE OF lead_id,team_id,workspace_instance_id ON deals
 FOR EACH ROW EXECUTE FUNCTION enforce_crm_lead_link_scope();
DROP TRIGGER IF EXISTS contacts_lead_link_scope ON contacts;
CREATE TRIGGER contacts_lead_link_scope BEFORE INSERT OR UPDATE OF lead_id,team_id,workspace_instance_id ON contacts
 FOR EACH ROW EXECUTE FUNCTION enforce_crm_lead_link_scope();
CREATE OR REPLACE FUNCTION enforce_contact_activity_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_scope uuid;
BEGIN
  SELECT c.workspace_instance_id INTO parent_scope FROM contacts c
    WHERE c.id=NEW.contact_id AND c.team_id IS NOT DISTINCT FROM NEW.team_id;
  IF NOT FOUND OR (NEW.workspace_instance_id IS NOT NULL AND NEW.workspace_instance_id IS DISTINCT FROM parent_scope) THEN
    RAISE EXCEPTION 'Contact activity scope mismatch' USING ERRCODE='23514';
  END IF;
  NEW.workspace_instance_id := parent_scope;
  RETURN NEW;
END $$;
UPDATE contact_activities a SET workspace_instance_id=c.workspace_instance_id FROM contacts c
 WHERE a.contact_id=c.id AND a.team_id=c.team_id AND a.workspace_instance_id IS NULL AND c.workspace_instance_id IS NOT NULL;
DROP TRIGGER IF EXISTS contact_activity_scope ON contact_activities;
CREATE TRIGGER contact_activity_scope BEFORE INSERT OR UPDATE OF contact_id,team_id,workspace_instance_id ON contact_activities
 FOR EACH ROW EXECUTE FUNCTION enforce_contact_activity_scope();
COMMIT;
