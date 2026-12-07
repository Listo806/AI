BEGIN;
CREATE TABLE IF NOT EXISTS workspace_bank_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 team_id uuid NOT NULL REFERENCES teams(id),
 requested_by uuid NOT NULL REFERENCES users(id),
 workspace_type varchar(64) NOT NULL,
 request_key uuid NOT NULL,
 monthly_cents integer NOT NULL DEFAULT 6700 CHECK (monthly_cents=6700),
 currency text NOT NULL DEFAULT 'USD' CHECK(currency='USD'),
 status text NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','cancelled')),
 created_at timestamptz NOT NULL DEFAULT now(),
 updated_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(team_id,request_key)
);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_bank_orders_one_draft ON workspace_bank_orders(team_id,workspace_type) WHERE status='draft';
COMMIT;
