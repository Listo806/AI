ALTER TABLE datafast_checkout_orders ADD COLUMN IF NOT EXISTS registration_consent boolean NOT NULL DEFAULT false;
CREATE TABLE IF NOT EXISTS datafast_registrations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 user_id uuid NOT NULL REFERENCES users(id),
 environment text NOT NULL CHECK (environment IN ('sandbox','production')),
 source_order_id uuid NOT NULL REFERENCES datafast_checkout_orders(id),
 registration_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 disabled_at timestamptz,
 UNIQUE(environment, registration_id)
);
CREATE INDEX IF NOT EXISTS datafast_registrations_owner_idx ON datafast_registrations(user_id,environment) WHERE disabled_at IS NULL;

ALTER TABLE datafast_registrations ADD COLUMN IF NOT EXISTS revoked_at timestamptz;
