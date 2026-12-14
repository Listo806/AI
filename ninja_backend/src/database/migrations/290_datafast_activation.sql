BEGIN;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_provider_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (provider IN ('stripe','paypal','paddle','manual','nuvei','ecuador_bank','datafast'));
ALTER TABLE datafast_checkout_orders ADD COLUMN IF NOT EXISTS quoted_team_id uuid REFERENCES teams(id), ADD COLUMN IF NOT EXISTS quoted_plan_id uuid REFERENCES subscription_plans(id), ADD COLUMN IF NOT EXISTS quoted_seat_limit integer CHECK (quoted_seat_limit > 0);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS datafast_order_id uuid REFERENCES datafast_checkout_orders(id);
CREATE UNIQUE INDEX IF NOT EXISTS payments_datafast_order_unique ON payments(datafast_order_id) WHERE datafast_order_id IS NOT NULL;
COMMIT;
