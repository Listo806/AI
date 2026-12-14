BEGIN;
CREATE TABLE IF NOT EXISTS datafast_recurring_agreements (
 subscription_id uuid PRIMARY KEY REFERENCES subscriptions(id),
 registration_id uuid NOT NULL REFERENCES datafast_registrations(id),
 source_order_id uuid NOT NULL REFERENCES datafast_checkout_orders(id),
 consent_at timestamptz NOT NULL,
 enabled boolean NOT NULL DEFAULT false,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS datafast_renewals (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 subscription_id uuid NOT NULL REFERENCES subscriptions(id),
 registration_id uuid NOT NULL REFERENCES datafast_registrations(id),
 period_end timestamp NOT NULL,
 billing_period text NOT NULL CHECK (billing_period IN ('monthly','annual')),
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 status text NOT NULL CHECK(status IN ('sending','review_required','paid')),
 provider_payment_id text UNIQUE,
 result_code text,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(subscription_id,period_end)
);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS datafast_renewal_id uuid REFERENCES datafast_renewals(id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_datafast_renewal_unique ON payments(datafast_renewal_id) WHERE datafast_renewal_id IS NOT NULL;
COMMIT;
