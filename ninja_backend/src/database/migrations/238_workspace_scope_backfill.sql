BEGIN;
-- Only backfill records with an explicit legacy identifier and exactly one
-- matching entitlement across ALL statuses. Never infer from team alone.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['contacts','leads','deals','ai_activity','lead_tasks'] LOOP
    EXECUTE format($sql$
      WITH candidates AS (
        SELECT r.id AS record_id, (array_agg(e.id))[1] AS instance_id
        FROM %I r JOIN workspace_entitlements e ON e.team_id = r.team_id
          AND (e.id::text = r.workspace_id::text OR e.workspace_id = r.workspace_id::text)
        WHERE r.workspace_instance_id IS NULL
        GROUP BY r.id HAVING count(*) = 1
      )
      UPDATE %I r SET workspace_instance_id = c.instance_id
      FROM candidates c WHERE r.id = c.record_id AND r.workspace_instance_id IS NULL
    $sql$, tbl, tbl);
  END LOOP;
END $$;
-- Contact activity inherits only from its explicitly scoped parent in the same account.
UPDATE contact_activities a SET workspace_instance_id = c.workspace_instance_id
FROM contacts c WHERE a.contact_id = c.id AND a.team_id = c.team_id
AND a.workspace_instance_id IS NULL AND c.workspace_instance_id IS NOT NULL;
COMMIT;
