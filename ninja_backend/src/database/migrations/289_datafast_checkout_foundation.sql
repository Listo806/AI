CREATE TABLE IF NOT EXISTS datafast_checkout_orders (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id uuid NOT NULL REFERENCES users(id),
    environment text NOT NULL CHECK (environment IN ('sandbox','production')),
    merchant_transaction_id text NOT NULL UNIQUE,
    checkout_id text,
    provider_payment_id text,
    plan_key text NOT NULL,
    billing_period text NOT NULL CHECK (billing_period IN ('monthly','annual')),
    amount_cents integer NOT NULL CHECK (amount_cents > 0),
    currency text NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
    zero_rated_cents integer NOT NULL CHECK (zero_rated_cents >= 0),
    taxable_cents integer NOT NULL CHECK (taxable_cents >= 0),
    vat_cents integer NOT NULL CHECK (vat_cents >= 0),
    status text NOT NULL DEFAULT 'created' CHECK (status IN ('created','pending','review_required','declined','verified','activated','expired')),
    result_code text,
    authorization_code text,
    provider_reference text,
    taboola_click_id text,
    subscription_id uuid REFERENCES subscriptions(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    verified_at timestamptz,
    CHECK (zero_rated_cents::bigint + taxable_cents + vat_cents = amount_cents),
    UNIQUE (environment, checkout_id),
    UNIQUE (environment, provider_payment_id)
);
CREATE INDEX IF NOT EXISTS datafast_checkout_user_idx ON datafast_checkout_orders(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS datafast_checkout_review_idx ON datafast_checkout_orders(created_at) WHERE status IN ('pending','review_required');
