-- psql -v account_id=... -v revision=... -v reference=... -v equity_verified=true -v calendar_verified=true -v execution_verified=true -v observed_breach=false -f this-file
-- Run ONLY as an independent verifier after reviewing authoritative source data.
\set ON_ERROR_STOP on
BEGIN;
INSERT INTO charts_demo_pass_evidence(account_id,generation,revision,verifier_reference,continuous_equity_verified,calendar_verified,execution_verified,observed_breach,issued_at,expires_at)
SELECT id,generation,:'revision',:'reference',:'equity_verified'::boolean,:'calendar_verified'::boolean,:'execution_verified'::boolean,:'observed_breach'::boolean,:'issued_at'::timestamptz,:'expires_at'::timestamptz
FROM charts_demo_accounts
WHERE id=:'account_id'::uuid AND account_type='challenge' AND challenge_status='target_reached_pending_checks'
AND charts_demo_pass_revision(id)=:'revision'
AND :'equity_verified'::boolean IS TRUE AND :'calendar_verified'::boolean IS TRUE
AND :'execution_verified'::boolean IS TRUE AND :'observed_breach'::boolean IS FALSE
AND :'issued_at'::timestamptz <= clock_timestamp() AND :'expires_at'::timestamptz > clock_timestamp()
AND :'expires_at'::timestamptz <= :'issued_at'::timestamptz + interval '24 hours'
ON CONFLICT(account_id,generation,revision) DO UPDATE SET
 verifier_reference=excluded.verifier_reference, issued_at=excluded.issued_at, expires_at=excluded.expires_at, verified_at=excluded.verified_at,
 continuous_equity_verified=excluded.continuous_equity_verified, calendar_verified=excluded.calendar_verified, execution_verified=excluded.execution_verified, observed_breach=excluded.observed_breach
WHERE charts_demo_pass_evidence.consumed_at IS NULL AND (charts_demo_pass_evidence.expires_at IS NULL OR charts_demo_pass_evidence.expires_at <= clock_timestamp()) RETURNING account_id,revision;
COMMIT;
-- Zero returned rows means no evidence was accepted. Never retry with a new revision without re-review.
