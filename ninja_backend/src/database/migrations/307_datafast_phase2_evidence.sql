BEGIN;
-- Only an explicitly enrolled, isolated v50 run may capture this evidence.
CREATE TABLE IF NOT EXISTS datafast_phase2_certification_evidence (
  order_id uuid PRIMARY KEY REFERENCES datafast_checkout_orders(id),
  run_id uuid NOT NULL,
  user_id uuid NOT NULL,
  http_status integer NOT NULL CHECK(http_status BETWEEN 100 AND 599),
  gateway_matches boolean NOT NULL,
  verification_status text NOT NULL CHECK(verification_status IN ('verified','pending','review_required')),
  response_json jsonb NOT NULL CHECK(jsonb_typeof(response_json)='object'),
  registration_returned boolean NOT NULL,
  captured_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(run_id,user_id) REFERENCES datafast_e2e_accounts(run_id,user_id),
  CHECK(verification_status<>'verified' OR (gateway_matches AND http_status BETWEEN 200 AND 299))
);
COMMIT;
