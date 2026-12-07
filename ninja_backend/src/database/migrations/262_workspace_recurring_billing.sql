BEGIN;
-- Separate monthly contracts; no payment or entitlement is created by this migration.
CREATE TABLE IF NOT EXISTS workspace_recurring_contracts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL REFERENCES teams(id),
 requested_by uuid NOT NULL REFERENCES users(id),
 workspace_type varchar(64) NOT NULL,
 workspace_instance_id uuid UNIQUE,
 request_key uuid NOT NULL,
 provider text NOT NULL CHECK (provider IN ('ecuador_bank','nuvei','paddle')),
 provider_customer_ref text,
 provider_subscription_ref text,
 monthly_cents integer NOT NULL DEFAULT 6700 CHECK (monthly_cents=6700),
 currency text NOT NULL DEFAULT 'USD' CHECK (currency='USD'),
 billing_interval text NOT NULL DEFAULT 'month' CHECK (billing_interval='month'),
 status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_payment','paid_pending_setup','active','past_due','cancelled','payment_failed')),
 current_period_start timestamptz,
 next_billing_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(team_id,request_key),
 UNIQUE(provider,provider_subscription_ref),
 FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id),
 CHECK (status NOT IN ('active','past_due') OR (workspace_instance_id IS NOT NULL AND current_period_start IS NOT NULL AND next_billing_at IS NOT NULL)),
 CHECK (next_billing_at IS NULL OR (current_period_start IS NOT NULL AND next_billing_at > current_period_start))
);
CREATE INDEX IF NOT EXISTS workspace_recurring_contracts_team_idx ON workspace_recurring_contracts(team_id,status);
CREATE INDEX IF NOT EXISTS workspace_recurring_contracts_due_idx ON workspace_recurring_contracts(next_billing_at) WHERE status IN ('active','past_due');
-- One billing cycle per contract and period. Provider payment references cannot be reused.
CREATE TABLE IF NOT EXISTS workspace_recurring_cycles (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 contract_id uuid NOT NULL REFERENCES workspace_recurring_contracts(id),
 period_start timestamptz NOT NULL,
 period_end timestamptz NOT NULL CHECK(period_end > period_start),
 subtotal_cents integer NOT NULL CHECK(subtotal_cents >= 0 AND subtotal_cents <= 6700),
 tax_cents integer NOT NULL CHECK(tax_cents >= 0),
 currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','failed','void')),
 provider text NOT NULL CHECK(provider IN ('ecuador_bank','nuvei','paddle')),
 provider_payment_ref text,
 paid_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(contract_id,period_start),
 UNIQUE(provider,provider_payment_ref),
 CHECK(status <> 'paid' OR (provider_payment_ref IS NOT NULL AND paid_at IS NOT NULL))
);
COMMIT;
