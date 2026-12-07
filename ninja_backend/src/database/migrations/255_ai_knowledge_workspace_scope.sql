BEGIN;
ALTER TABLE ai_agent_knowledge_items ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
ALTER TABLE ai_agent_knowledge_items ADD CONSTRAINT ai_knowledge_instance_account_fk FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_ai_knowledge_instance_status ON ai_agent_knowledge_items(team_id, workspace_instance_id, status, updated_at DESC);
WITH single_instance AS (
 SELECT team_id, (array_agg(id))[1] AS instance_id FROM workspace_entitlements
 GROUP BY team_id HAVING count(*) = 1 AND bool_and(status = 'active')
)
UPDATE ai_agent_knowledge_items k SET workspace_instance_id = e.instance_id
FROM single_instance e WHERE k.team_id = e.team_id AND k.workspace_instance_id IS NULL;
COMMIT;
