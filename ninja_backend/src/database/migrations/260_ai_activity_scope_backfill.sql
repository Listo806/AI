BEGIN;
-- Recover scope only from an explicitly linked lead in the same account.
UPDATE ai_activity a
SET workspace_instance_id = l.workspace_instance_id
FROM leads l JOIN workspace_entitlements e
  ON e.id = l.workspace_instance_id AND e.team_id = l.team_id
WHERE a.workspace_instance_id IS NULL
  AND a.lead_id = l.id AND a.team_id = l.team_id;
-- Leave unlinked historical events untouched: their original workspace is unknown.
CREATE INDEX IF NOT EXISTS idx_ai_activity_instance_created
  ON ai_activity (team_id, workspace_instance_id, created_at DESC, id);
COMMIT;
