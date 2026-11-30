-- Run as database owner with psql -v verifier_role=... -v worker_role=...
-- Roles must already exist and be distinct non-owner, non-superuser identities.
\set ON_ERROR_STOP on
BEGIN;
GRANT USAGE ON SCHEMA public TO :"verifier_role", :"worker_role";
GRANT SELECT ON charts_demo_accounts, charts_demo_positions, charts_demo_orders, charts_demo_executions, charts_demo_ledger, charts_demo_challenge_days, charts_demo_equity_observations TO :"verifier_role";
GRANT SELECT ON charts_demo_cutoff_reviews, charts_demo_cutoff_decisions, charts_demo_cutoff_resolutions TO :"verifier_role", :"worker_role";
GRANT SELECT ON charts_demo_quote_ticks, charts_demo_quote_poll_events, charts_demo_history_recovery_attempts TO :"verifier_role";
GRANT SELECT ON charts_demo_threshold_events TO :"verifier_role", :"worker_role";
GRANT EXECUTE ON FUNCTION charts_demo_pass_revision(uuid) TO :"verifier_role", :"worker_role";
REVOKE ALL ON charts_demo_pass_evidence FROM PUBLIC, :"worker_role", :"verifier_role";
GRANT SELECT, UPDATE(consumed_at) ON charts_demo_pass_evidence TO :"worker_role";
GRANT SELECT, INSERT(account_id,generation,revision,verifier_reference,continuous_equity_verified,calendar_verified,execution_verified,observed_breach,issued_at,expires_at) ON charts_demo_pass_evidence TO :"verifier_role";
GRANT UPDATE(verifier_reference,issued_at,expires_at,verified_at,continuous_equity_verified,calendar_verified,execution_verified,observed_breach) ON charts_demo_pass_evidence TO :"verifier_role";
GRANT SELECT, INSERT, UPDATE(reason,last_seen_at) ON charts_demo_verification_queue TO :"verifier_role";
GRANT SELECT ON charts_demo_verification_decisions TO :"verifier_role";
GRANT SELECT ON charts_demo_verification_decisions, charts_demo_verification_queue TO :"worker_role";
COMMIT;
-- Inspect inherited grants and ownership separately. An owner cannot be restricted by REVOKE.
