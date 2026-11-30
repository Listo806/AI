BEGIN;
ALTER TABLE charts_demo_orders ADD COLUMN instrument_cutoff_at timestamptz;
ALTER TABLE charts_demo_positions ADD COLUMN instrument_cutoff_at timestamptz;
COMMIT;
