BEGIN;
-- Legacy rows predate this marker. A pending legacy checkout may be verified
-- only by the configured gateway and exact transaction/phase code. Do not backfill
-- existing verified rows based on environment alone.
ALTER TABLE datafast_checkout_orders
  ADD COLUMN IF NOT EXISTS certification_phase smallint CHECK (certification_phase IN (1,2));

-- Sandbox-only certification operation. No relationship to payments/subscriptions;
-- no card data, token value, payer profile or raw gateway response is stored here.
CREATE TABLE IF NOT EXISTS datafast_sandbox_recurring_tests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_order_id uuid NOT NULL UNIQUE REFERENCES datafast_checkout_orders(id),
  registration_id uuid NOT NULL REFERENCES datafast_registrations(id),
  user_id uuid NOT NULL REFERENCES users(id),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 5000),
  status text NOT NULL CHECK (status IN ('sending','verified','review_required')),
  result_code text,
  provider_payment_id text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMIT;
