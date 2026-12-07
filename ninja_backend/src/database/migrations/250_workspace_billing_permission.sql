BEGIN;
ALTER TABLE team_members ADD COLUMN IF NOT EXISTS workspace_billing_allowed boolean NOT NULL DEFAULT false;
COMMIT;
