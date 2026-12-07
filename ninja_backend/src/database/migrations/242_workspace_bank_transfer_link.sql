BEGIN;
ALTER TABLE workspace_bank_orders ADD COLUMN IF NOT EXISTS bank_transfer_id uuid UNIQUE;
ALTER TABLE workspace_bank_orders ADD COLUMN IF NOT EXISTS paid_at timestamptz;
ALTER TABLE workspace_bank_orders DROP CONSTRAINT IF EXISTS workspace_bank_orders_status_check;
ALTER TABLE workspace_bank_orders ADD CONSTRAINT workspace_bank_orders_status_check CHECK(status IN ('draft','cancelled','awaiting_transfer','pending_review','paid_pending_setup','active','rejected'));
DROP INDEX IF EXISTS workspace_bank_orders_one_draft;
CREATE UNIQUE INDEX workspace_bank_orders_one_draft ON workspace_bank_orders(team_id,workspace_type) WHERE status IN ('draft','awaiting_transfer','pending_review','paid_pending_setup');
COMMIT;
