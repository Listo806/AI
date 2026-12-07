BEGIN;
CREATE TABLE IF NOT EXISTS pipeline_instance_stages (
 team_id uuid NOT NULL, workspace_instance_id uuid NOT NULL,
 stage_key varchar(40) NOT NULL CHECK (stage_key IN ('new','qualified','proposal','negotiation','won','lost')),
 label varchar(80) NOT NULL, color varchar(7) NOT NULL, position integer NOT NULL CHECK(position BETWEEN 1 AND 6),
 PRIMARY KEY(team_id,workspace_instance_id,stage_key), UNIQUE(team_id,workspace_instance_id,position),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT
);
-- Copy only complete canonical configurations with an unambiguous legacy deal mapping.
WITH mapping AS (
 SELECT DISTINCT workspace_id,team_id,workspace_instance_id FROM deals WHERE workspace_id IS NOT NULL AND team_id IS NOT NULL AND workspace_instance_id IS NOT NULL
), unique_mapping AS (
 SELECT m.* FROM mapping m WHERE (SELECT count(*) FROM mapping x WHERE x.workspace_id=m.workspace_id)=1
 AND (SELECT count(*) FROM mapping x WHERE x.team_id=m.team_id AND x.workspace_instance_id=m.workspace_instance_id)=1
), valid AS (
 SELECT workspace_id FROM pipeline_workspace_stages GROUP BY workspace_id HAVING count(*)=6 AND count(*) FILTER(WHERE stage_key IN ('new','qualified','proposal','negotiation','won','lost') AND position BETWEEN 1 AND 6)=6
)
INSERT INTO pipeline_instance_stages(team_id,workspace_instance_id,stage_key,label,color,position)
 SELECT m.team_id,m.workspace_instance_id,s.stage_key,s.label,s.color,s.position FROM unique_mapping m JOIN valid v ON v.workspace_id::text = m.workspace_id::text JOIN pipeline_workspace_stages s ON s.workspace_id = v.workspace_id
 ON CONFLICT DO NOTHING;
COMMIT;
