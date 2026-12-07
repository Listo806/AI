BEGIN;
CREATE TABLE workspace_billing_quotes (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL REFERENCES teams(id),
 requested_by uuid NOT NULL REFERENCES users(id),
 subscription_id uuid NOT NULL REFERENCES subscriptions(id),
 workspace_type varchar(64) NOT NULL,
 provider text NOT NULL CHECK(provider IN ('paddle','nuvei','ecuador_bank')),
 request_key uuid NOT NULL,
 currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 monthly_cents integer NOT NULL DEFAULT 6700 CHECK(monthly_cents=6700),
 status text NOT NULL DEFAULT 'unavailable' CHECK(status IN ('unavailable','confirmed','consumed')),
 provider_quote_ref text,
 initial_subtotal_cents integer CHECK(initial_subtotal_cents>=0),
 proration_cents integer,
 tax_cents integer CHECK(tax_cents>=0),
 due_cents integer CHECK(due_cents>=0),
 next_billing_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL,
 UNIQUE(team_id,request_key),
 UNIQUE(provider,provider_quote_ref),
 CHECK(expires_at>created_at),
 CHECK(status='unavailable' OR (provider_quote_ref IS NOT NULL AND initial_subtotal_cents IS NOT NULL AND proration_cents IS NOT NULL AND tax_cents IS NOT NULL AND due_cents IS NOT NULL AND next_billing_at IS NOT NULL AND due_cents::bigint=initial_subtotal_cents::bigint+proration_cents+tax_cents))
);
CREATE INDEX workspace_billing_quotes_account_idx ON workspace_billing_quotes(team_id,expires_at);
COMMIT;
