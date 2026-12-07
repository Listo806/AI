BEGIN;
-- Preserve legacy workspace_id (type or historical identifier). New scope is nullable
-- until every writer and reader is migrated. Never guess ownership of unscoped rows.
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['contacts','leads','deals','contact_activities','ai_activity','lead_tasks'] LOOP
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS workspace_instance_id uuid', tbl);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON %I (team_id, workspace_instance_id)', 'idx_' || tbl || '_instance_scope', tbl);
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT NOT VALID', tbl, tbl || '_instance_account_fk');
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (workspace_instance_id IS NULL OR team_id IS NOT NULL) NOT VALID', tbl, tbl || '_instance_team_required');
  END LOOP;
END $$;
CREATE TABLE IF NOT EXISTS workspace_instance_settings (
  team_id uuid NOT NULL,
  workspace_instance_id uuid NOT NULL,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (team_id, workspace_instance_id),
  FOREIGN KEY (team_id, workspace_instance_id) REFERENCES workspace_entitlements(team_id,id) ON DELETE RESTRICT
);
COMMIT;
