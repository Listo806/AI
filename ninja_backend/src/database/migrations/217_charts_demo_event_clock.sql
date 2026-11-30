BEGIN;
ALTER TABLE charts_demo_positions ALTER COLUMN opened_at SET DEFAULT clock_timestamp();
ALTER TABLE charts_demo_orders ALTER COLUMN created_at SET DEFAULT clock_timestamp();
ALTER TABLE charts_demo_executions ALTER COLUMN executed_at SET DEFAULT clock_timestamp();
ALTER TABLE charts_demo_ledger ALTER COLUMN occurred_at SET DEFAULT clock_timestamp();
COMMIT;
