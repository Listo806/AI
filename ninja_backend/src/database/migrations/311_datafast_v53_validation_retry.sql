BEGIN;
-- Requires 310. Additive metadata only; nobody is reconciled by this migration.
-- Keep the original status/result/evidence and allow at most one narrowly
-- reconciled, non-reusable validation-error attempt per v53 run.
ALTER TABLE datafast_checkout_orders
  ADD COLUMN IF NOT EXISTS v53_validation_closed_at timestamptz,
  ADD COLUMN IF NOT EXISTS v53_validation_confirmation text,
  ADD COLUMN IF NOT EXISTS v53_validation_closed_by text;
ALTER TABLE datafast_checkout_orders
  DROP CONSTRAINT IF EXISTS datafast_v53_validation_close_check;
ALTER TABLE datafast_checkout_orders
  ADD CONSTRAINT datafast_v53_validation_close_check CHECK (
    (v53_validation_closed_at IS NULL AND v53_validation_confirmation IS NULL AND v53_validation_closed_by IS NULL)
    OR
    (v53_validation_closed_at IS NOT NULL
     AND COALESCE(length(btrim(v53_validation_confirmation)) BETWEEN 1 AND 200,false)
     AND COALESCE(length(btrim(v53_validation_closed_by)) BETWEEN 1 AND 200,false)
     AND v53_case IS NOT DISTINCT FROM 'decline'::text
     AND e2e_run_id IS NOT NULL AND environment='sandbox'
     AND certification_phase IS NOT DISTINCT FROM 2
     AND amount_cents=300 AND currency='USD'
     AND status='review_required'
     AND result_code IS NOT DISTINCT FROM '100.100.400'::text
     AND provider_payment_id IS NULL AND subscription_id IS NULL
     AND authorization_code IS NULL AND verified_at IS NULL
     AND registration_consent=false)
  );
-- PostgreSQL enforces one active attempt per scenario, including concurrent
-- checkout creates. Only the explicit, narrowly constrained closure frees it.
DROP INDEX IF EXISTS datafast_v53_one_case_per_run;
CREATE UNIQUE INDEX datafast_v53_one_case_per_run
 ON datafast_checkout_orders(e2e_run_id,v53_case)
 WHERE v53_case IS NOT NULL AND v53_validation_closed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS datafast_v53_one_validation_close_per_run
 ON datafast_checkout_orders(e2e_run_id)
 WHERE v53_validation_closed_at IS NOT NULL;
COMMIT;
