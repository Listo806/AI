BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS challenge_status text CHECK(challenge_status IN ('in_progress','target_reached_pending_checks','passed','breached'));
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS challenge_threshold numeric(24,8);
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS challenge_cutoff_exception boolean NOT NULL DEFAULT false;
COMMIT;
