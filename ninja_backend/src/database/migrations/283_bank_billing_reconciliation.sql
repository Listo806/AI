BEGIN;
ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS entitlement_period_end timestamptz;
ALTER TABLE crm_bank_refunds ADD COLUMN IF NOT EXISTS refund_type text CHECK(refund_type IN ('full','partial'));
COMMIT;
