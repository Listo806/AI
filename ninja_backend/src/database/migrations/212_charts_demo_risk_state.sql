BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS stopout_active boolean NOT NULL DEFAULT false;
COMMIT;
