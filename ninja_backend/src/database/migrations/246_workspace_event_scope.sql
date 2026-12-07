BEGIN;
ALTER TABLE events ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE events ADD CONSTRAINT events_instance_account_fk FOREIGN KEY (team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT NOT VALID;
ALTER TABLE events ADD CONSTRAINT events_instance_team_required CHECK (workspace_instance_id IS NULL OR team_id IS NOT NULL) NOT VALID;
CREATE INDEX IF NOT EXISTS idx_events_instance_entity ON events(team_id,workspace_instance_id,entity_type,entity_id,created_at DESC);
UPDATE events e SET workspace_instance_id=l.workspace_instance_id FROM leads l WHERE e.entity_type='lead' AND e.entity_id=l.id AND e.team_id=l.team_id AND e.workspace_instance_id IS NULL AND l.workspace_instance_id IS NOT NULL;
UPDATE events e SET workspace_instance_id=d.workspace_instance_id FROM deals d WHERE e.entity_type='deal' AND e.entity_id=d.id AND e.team_id=d.team_id AND e.workspace_instance_id IS NULL AND d.workspace_instance_id IS NOT NULL;
CREATE OR REPLACE FUNCTION inherit_crm_event_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_team uuid; parent_scope uuid;
BEGIN
  IF NEW.entity_type='lead' THEN
    SELECT team_id,workspace_instance_id INTO parent_team,parent_scope FROM leads WHERE id=NEW.entity_id;
  ELSIF NEW.entity_type='deal' THEN
    SELECT team_id,workspace_instance_id INTO parent_team,parent_scope FROM deals WHERE id=NEW.entity_id;
  ELSE RETURN NEW;
  END IF;
  IF FOUND THEN
    IF NEW.team_id IS DISTINCT FROM parent_team OR (NEW.workspace_instance_id IS NOT NULL AND NEW.workspace_instance_id IS DISTINCT FROM parent_scope) THEN
      RAISE EXCEPTION 'CRM event scope mismatch' USING ERRCODE='23514';
    END IF;
    NEW.workspace_instance_id := parent_scope;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER crm_event_scope BEFORE INSERT OR UPDATE OF entity_type,entity_id,team_id,workspace_instance_id ON events FOR EACH ROW EXECUTE FUNCTION inherit_crm_event_scope();
COMMIT;
