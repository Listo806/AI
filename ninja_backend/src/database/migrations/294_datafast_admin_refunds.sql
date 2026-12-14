BEGIN;
CREATE TABLE IF NOT EXISTS datafast_admin_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 checkout_id uuid REFERENCES datafast_checkout_orders(id),
 renewal_id uuid REFERENCES datafast_renewals(id),
 actor_id uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('reconciliation_note','refund_request')),
 amount_cents integer NOT NULL DEFAULT 0 CHECK(amount_cents>=0),
 note text NOT NULL CHECK(length(note) BETWEEN 1 AND 1000),
 request_id uuid NOT NULL UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),
 CHECK(num_nonnulls(checkout_id,renewal_id)=1),
 CHECK((action='refund_request' AND amount_cents>0) OR (action='reconciliation_note' AND amount_cents=0))
);
CREATE INDEX IF NOT EXISTS datafast_cases_checkout_idx ON datafast_admin_cases(checkout_id);
CREATE INDEX IF NOT EXISTS datafast_cases_renewal_idx ON datafast_admin_cases(renewal_id);
COMMIT;
