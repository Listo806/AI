BEGIN;
ALTER TABLE workspace_bank_orders ADD COLUMN billing_quote_id uuid REFERENCES workspace_billing_quotes(id);
CREATE UNIQUE INDEX workspace_bank_orders_quote_unique ON workspace_bank_orders(billing_quote_id) WHERE billing_quote_id IS NOT NULL;
COMMIT;
