BEGIN;
-- No accounts/transactions enrolled automatically. Existing v52 evidence untouched.
CREATE TABLE IF NOT EXISTS datafast_v53_accounts (
  run_id uuid NOT NULL REFERENCES datafast_e2e_environment(run_id),
  user_id uuid NOT NULL REFERENCES users(id),
  team_id uuid NOT NULL REFERENCES teams(id),
  slot text NOT NULL CHECK(slot IN ('A','B','C')),
  test_email text NOT NULL CHECK(test_email=lower(btrim(test_email))),
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(run_id,user_id), UNIQUE(run_id,team_id), UNIQUE(run_id,slot)
);
ALTER TABLE datafast_checkout_orders ADD COLUMN IF NOT EXISTS v53_case text;
ALTER TABLE datafast_checkout_orders DROP CONSTRAINT IF EXISTS datafast_v53_case_check;
ALTER TABLE datafast_checkout_orders ADD CONSTRAINT datafast_v53_case_check CHECK(
  v53_case IS NULL OR (v53_case IN ('decline','approval_a','approval_b','tokenized') AND environment='sandbox' AND certification_phase=2 AND e2e_run_id IS NOT NULL));
CREATE UNIQUE INDEX IF NOT EXISTS datafast_v53_one_case_per_run
 ON datafast_checkout_orders(e2e_run_id,v53_case) WHERE v53_case IS NOT NULL;
CREATE TABLE IF NOT EXISTS datafast_v53_evidence (
 order_id uuid PRIMARY KEY REFERENCES datafast_checkout_orders(id),
 run_id uuid NOT NULL,
 user_id uuid NOT NULL,
 http_status integer NOT NULL CHECK(http_status BETWEEN 100 AND 599),
 gateway_matches boolean NOT NULL,
 verification_status text NOT NULL CHECK(verification_status IN ('verified','declined','pending','review_required')),
 response_json jsonb NOT NULL CHECK(jsonb_typeof(response_json)='object'),
 registration_returned boolean NOT NULL,
 captured_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(run_id,user_id) REFERENCES datafast_v53_accounts(run_id,user_id),
 CHECK(verification_status NOT IN ('verified','declined') OR gateway_matches)
);
CREATE TABLE IF NOT EXISTS datafast_v53_voids (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 order_id uuid NOT NULL UNIQUE REFERENCES datafast_checkout_orders(id),
 run_id uuid NOT NULL UNIQUE REFERENCES datafast_e2e_environment(run_id),
 actor_id uuid NOT NULL REFERENCES users(id),
 amount_cents integer NOT NULL CHECK(amount_cents=312),
 reason text NOT NULL CHECK(length(reason) BETWEEN 1 AND 1000),
 status text NOT NULL CHECK(status IN ('sending','verified','review_required')),
 response_json jsonb CHECK(response_json IS NULL OR jsonb_typeof(response_json)='object'),
 http_status integer CHECK(http_status BETWEEN 100 AND 599),
 provider_payment_id text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE datafast_sandbox_recurring_tests ADD COLUMN IF NOT EXISTS v53_response_json jsonb;
COMMIT;
