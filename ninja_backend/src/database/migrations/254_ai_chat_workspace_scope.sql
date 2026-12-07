BEGIN;
ALTER TABLE ai_agent_chat_sessions ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE ai_agent_chat_sessions ADD CONSTRAINT ai_chat_instance_account_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_ai_chat_instance_updated ON ai_agent_chat_sessions(team_id, workspace_instance_id, updated_at DESC);
-- Only backfill accounts with exactly one entitlement, which must be active.
WITH single_instance AS (
 SELECT team_id, (array_agg(id))[1] AS instance_id
 FROM workspace_entitlements GROUP BY team_id
 HAVING count(*) = 1 AND bool_and(status = 'active')
)
UPDATE ai_agent_chat_sessions s SET workspace_instance_id = e.instance_id
FROM single_instance e WHERE s.team_id = e.team_id AND s.workspace_instance_id IS NULL;
COMMIT;
