BEGIN;
UPDATE events e SET workspace_instance_id=p.workspace_instance_id FROM properties p
WHERE e.entity_type='property' AND e.entity_id=p.id AND e.team_id=p.team_id AND e.workspace_instance_id IS NULL AND p.workspace_instance_id IS NOT NULL;
CREATE OR REPLACE FUNCTION inherit_crm_event_scope() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_team uuid; parent_scope uuid;
BEGIN
  IF NEW.entity_type='lead' THEN
    SELECT team_id,workspace_instance_id INTO parent_team,parent_scope FROM leads WHERE id=NEW.entity_id;
  ELSIF NEW.entity_type='deal' THEN
    SELECT team_id,workspace_instance_id INTO parent_team,parent_scope FROM deals WHERE id=NEW.entity_id;
  ELSIF NEW.entity_type='property' THEN
    SELECT team_id,workspace_instance_id INTO parent_team,parent_scope FROM properties WHERE id=NEW.entity_id;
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
COMMIT;
