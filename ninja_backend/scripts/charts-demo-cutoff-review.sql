-- psql script, trusted database operator only. Supply account_id, session_date, reviewer_id,
-- decision, reason, evidence_json, adjustment (empty for non-adjustment decisions).
-- Reviewer identity must be verified by the operator; this is not a public API.
\set ON_ERROR_STOP on
BEGIN;
SELECT id FROM charts_demo_accounts WHERE id=:'account_id'::uuid AND account_type='challenge' FOR UPDATE;
INSERT INTO charts_demo_cutoff_decisions(account_id,generation,session_date,reviewer_id,decision,reason,evidence,proposed_adjustment)
SELECT a.id,a.generation,r.session_date,:'reviewer_id'::uuid,:'decision',:'reason',:'evidence_json'::jsonb,NULLIF(:'adjustment','')::numeric
FROM charts_demo_accounts a JOIN charts_demo_cutoff_reviews r ON r.account_id=a.id AND r.generation=a.generation
WHERE a.id=:'account_id'::uuid AND a.account_type='challenge' AND a.challenge_cutoff_exception AND r.session_date=:'session_date'::date
RETURNING id,created_at;
COMMIT;
