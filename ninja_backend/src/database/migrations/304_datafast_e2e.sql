BEGIN;
-- Empty by default. Never seed a run or test account in a normal deployment.
CREATE TABLE IF NOT EXISTS datafast_e2e_environment (
  run_id uuid PRIMARY KEY,
  database_name text NOT NULL CHECK (database_name ~ '^cortexa_datafast_e2e_[a-z0-9_]+$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS datafast_e2e_accounts (
  run_id uuid NOT NULL REFERENCES datafast_e2e_environment(run_id),
  user_id uuid NOT NULL REFERENCES users(id),
  team_id uuid NOT NULL REFERENCES teams(id),
  pass_kind text NOT NULL CHECK (pass_kind IN ('admin','customer')),
  PRIMARY KEY(run_id,user_id), UNIQUE(run_id,team_id), UNIQUE(run_id,pass_kind)
);
ALTER TABLE datafast_checkout_orders ADD COLUMN IF NOT EXISTS e2e_run_id uuid REFERENCES datafast_e2e_environment(run_id);
CREATE TABLE IF NOT EXISTS datafast_e2e_activations (
  order_id uuid PRIMARY KEY REFERENCES datafast_checkout_orders(id),
  run_id uuid NOT NULL REFERENCES datafast_e2e_environment(run_id),
  user_id uuid NOT NULL REFERENCES users(id),
  team_id uuid NOT NULL REFERENCES teams(id),
  subscription_id uuid NOT NULL UNIQUE REFERENCES subscriptions(id),
  payment_id uuid NOT NULL UNIQUE REFERENCES payments(id),
  amount_cents integer NOT NULL CHECK (amount_cents BETWEEN 1 AND 5000),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(run_id,user_id), UNIQUE(run_id,team_id),
  FOREIGN KEY(run_id,user_id) REFERENCES datafast_e2e_accounts(run_id,user_id)
);
-- A completely separate test sink. The existing external Taboola worker never reads it.
CREATE TABLE IF NOT EXISTS datafast_e2e_tracking_events (
  run_id uuid NOT NULL REFERENCES datafast_e2e_environment(run_id),
  customer_id uuid NOT NULL REFERENCES users(id),
  event_name text NOT NULL CHECK(event_name='first_paid_subscription'),
  order_id uuid NOT NULL UNIQUE REFERENCES datafast_e2e_activations(order_id),
  value_cents integer NOT NULL CHECK(value_cents BETWEEN 1 AND 5000),
  currency text NOT NULL CHECK(currency='USD'),
  status text NOT NULL DEFAULT 'captured_test_only' CHECK(status='captured_test_only'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(run_id,customer_id,event_name)
);
COMMIT;
