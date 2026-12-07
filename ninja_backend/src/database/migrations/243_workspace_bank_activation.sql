BEGIN;
ALTER TABLE workspace_bank_orders ADD COLUMN IF NOT EXISTS workspace_instance_id uuid UNIQUE;
ALTER TABLE workspace_bank_orders ADD COLUMN IF NOT EXISTS activated_at timestamptz;
ALTER TABLE workspace_bank_orders ADD COLUMN IF NOT EXISTS next_billing_at timestamptz;
ALTER TABLE workspace_bank_orders ADD CONSTRAINT workspace_bank_orders_instance_fk FOREIGN KEY(team_id,workspace_instance_id) REFERENCES workspace_entitlements(team_id,id);
COMMIT;
