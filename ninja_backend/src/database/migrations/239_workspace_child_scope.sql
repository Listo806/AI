BEGIN;
-- Child records inherit scope only from a parent in the same account.
CREATE OR REPLACE FUNCTION enforce_lead_child_workspace() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE parent_scope uuid;
BEGIN
  IF NEW.lead_id IS NULL THEN RETURN NEW; END IF;
  SELECT l.workspace_instance_id INTO parent_scope FROM leads l
    WHERE l.id = NEW.lead_id AND l.team_id IS NOT DISTINCT FROM NEW.team_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Lead child account mismatch' USING ERRCODE = '23514'; END IF;
  IF NEW.workspace_instance_id IS NOT NULL AND NEW.workspace_instance_id IS DISTINCT FROM parent_scope THEN
    RAISE EXCEPTION 'Lead child workspace mismatch' USING ERRCODE = '23514';
  END IF;
  NEW.workspace_instance_id := parent_scope;
  RETURN NEW;
END $$;
UPDATE lead_tasks t SET workspace_instance_id=l.workspace_instance_id FROM leads l
 WHERE t.lead_id=l.id AND t.team_id IS NOT DISTINCT FROM l.team_id
 AND t.workspace_instance_id IS NULL AND l.workspace_instance_id IS NOT NULL;
UPDATE ai_activity a SET workspace_instance_id=l.workspace_instance_id FROM leads l
 WHERE a.lead_id=l.id AND a.team_id=l.team_id
 AND a.workspace_instance_id IS NULL AND l.workspace_instance_id IS NOT NULL;
DROP TRIGGER IF EXISTS lead_tasks_workspace_scope ON lead_tasks;
CREATE TRIGGER lead_tasks_workspace_scope BEFORE INSERT OR UPDATE OF lead_id,team_id,workspace_instance_id ON lead_tasks
 FOR EACH ROW EXECUTE FUNCTION enforce_lead_child_workspace();
DROP TRIGGER IF EXISTS ai_activity_workspace_scope ON ai_activity;
CREATE TRIGGER ai_activity_workspace_scope BEFORE INSERT OR UPDATE OF lead_id,team_id,workspace_instance_id ON ai_activity
 FOR EACH ROW EXECUTE FUNCTION enforce_lead_child_workspace();
COMMIT;
