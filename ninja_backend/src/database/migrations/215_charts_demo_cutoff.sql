BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS challenge_cutoff_day date;
COMMIT;
