BEGIN;
ALTER TABLE agent_buyer_engagements ADD COLUMN IF NOT EXISTS team_id uuid, ADD COLUMN IF NOT EXISTS workspace_instance_id uuid;
-- Only backfill rows whose current lead, buyer and assigned agent agree.
UPDATE agent_buyer_engagements g SET team_id=l.team_id, workspace_instance_id=l.workspace_instance_id
FROM leads l JOIN workspace_entitlements e ON e.team_id=l.team_id AND e.id=l.workspace_instance_id
WHERE g.lead_id=l.id AND g.buyer_id=l.buyer_id AND g.agent_id=l.assigned_to
AND g.team_id IS NULL AND g.workspace_instance_id IS NULL;
ALTER TABLE agent_buyer_engagements ADD CONSTRAINT engagement_workspace_pair CHECK ((team_id IS NULL) = (workspace_instance_id IS NULL));
ALTER TABLE agent_buyer_engagements ADD CONSTRAINT engagement_workspace_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS engagement_workspace_history_idx ON agent_buyer_engagements(team_id,workspace_instance_id,agent_id,buyer_id,engagement_at DESC);
COMMIT;
