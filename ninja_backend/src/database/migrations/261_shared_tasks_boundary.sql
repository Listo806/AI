BEGIN;
CREATE VIEW legacy_shared_tasks AS
SELECT * FROM team_tasks
WHERE workspace_instance_id IS NULL
  AND task_type IS DISTINCT FROM 'business'
  AND NOT COALESCE('business-suite'=ANY(labels),false)
WITH LOCAL CHECK OPTION;
COMMIT;
