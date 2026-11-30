BEGIN;
CREATE TABLE IF NOT EXISTS charts_demo_accounts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 account_type text NOT NULL CHECK(account_type IN ('practice','challenge')),
 currency text NOT NULL CHECK(currency ~ '^[A-Z]{3}$'), timezone text NOT NULL,
 starting_balance numeric(24,8) NOT NULL CHECK(starting_balance > 0),
 balance numeric(24,8) NOT NULL, rules jsonb NOT NULL DEFAULT '{}',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,user_id)
);
CREATE INDEX IF NOT EXISTS charts_demo_accounts_user_idx ON charts_demo_accounts(user_id);
CREATE TABLE IF NOT EXISTS charts_demo_ledger (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 event_key text NOT NULL, kind text NOT NULL CHECK(kind IN ('deposit','withdrawal','realized','commission','swap')),
 amount numeric(24,8) NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account_id,event_key)
);
CREATE TABLE IF NOT EXISTS charts_demo_instruments (
 symbol text PRIMARY KEY, specification jsonb NOT NULL, enabled boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS charts_demo_orders (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 request_key text NOT NULL, symbol text NOT NULL REFERENCES charts_demo_instruments(symbol),
 side text NOT NULL CHECK(side IN ('buy','sell')), kind text NOT NULL CHECK(kind IN ('market','limit','stop')),
 volume numeric(24,8) NOT NULL CHECK(volume>0), requested_price numeric(24,8), sl numeric(24,8), tp numeric(24,8),
 status text NOT NULL CHECK(status IN ('pending','filled','canceled','rejected')),
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account_id,request_key), UNIQUE(account_id,id)
);
CREATE TABLE IF NOT EXISTS charts_demo_positions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 order_id uuid NOT NULL, symbol text NOT NULL REFERENCES charts_demo_instruments(symbol), side text NOT NULL CHECK(side IN ('buy','sell')),
 volume numeric(24,8) NOT NULL CHECK(volume>=0), entry_price numeric(24,8) NOT NULL CHECK(entry_price>0),
 sl numeric(24,8), tp numeric(24,8), opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz,
 FOREIGN KEY(account_id,order_id) REFERENCES charts_demo_orders(account_id,id), UNIQUE(account_id,id)
);
CREATE TABLE IF NOT EXISTS charts_demo_executions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 order_id uuid NOT NULL, position_id uuid NOT NULL, event_key text NOT NULL,
 direction text NOT NULL CHECK(direction IN ('in','out')), volume numeric(24,8) NOT NULL CHECK(volume>0),
 price numeric(24,8) NOT NULL CHECK(price>0), realized numeric(24,8) NOT NULL DEFAULT 0,
 commission numeric(24,8) NOT NULL DEFAULT 0, swap numeric(24,8) NOT NULL DEFAULT 0,
 executed_at timestamptz NOT NULL DEFAULT now(), UNIQUE(account_id,event_key),
 FOREIGN KEY(account_id,order_id) REFERENCES charts_demo_orders(account_id,id),
 FOREIGN KEY(account_id,position_id) REFERENCES charts_demo_positions(account_id,id)
);
CREATE TABLE IF NOT EXISTS charts_demo_challenge_days (
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id), trading_day date NOT NULL,
 closing_balance numeric(24,8) NOT NULL, net_profit numeric(24,8) NOT NULL,
 threshold numeric(24,8) NOT NULL, PRIMARY KEY(account_id,trading_day)
);
COMMIT;
