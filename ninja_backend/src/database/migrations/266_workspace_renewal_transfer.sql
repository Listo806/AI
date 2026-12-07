BEGIN;
ALTER TABLE workspace_recurring_cycles ADD COLUMN IF NOT EXISTS bank_transfer_id uuid REFERENCES cortexa_ec_bank_transfers(id);
CREATE UNIQUE INDEX IF NOT EXISTS workspace_renewal_transfer_unique ON workspace_recurring_cycles(bank_transfer_id) WHERE bank_transfer_id IS NOT NULL;
COMMIT;
