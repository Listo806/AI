BEGIN;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS bank_recurring_cents integer;
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS bank_billing_period text;
ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS subscription_id uuid REFERENCES subscriptions(id);
ALTER TABLE team_addon_history ADD COLUMN IF NOT EXISTS bank_transfer_id uuid UNIQUE REFERENCES cortexa_ec_bank_transfers(id);
CREATE TABLE IF NOT EXISTS crm_bank_refunds (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), transfer_id uuid NOT NULL REFERENCES cortexa_ec_bank_transfers(id),
 amount_cents integer NOT NULL CHECK(amount_cents>0), bank_reference text NOT NULL UNIQUE,
 reason text NOT NULL, recorded_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS crm_bank_refunds_transfer_idx ON crm_bank_refunds(transfer_id);
COMMIT;
