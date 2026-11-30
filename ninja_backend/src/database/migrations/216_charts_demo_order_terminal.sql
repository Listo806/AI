BEGIN;
ALTER TABLE charts_demo_orders ADD COLUMN IF NOT EXISTS terminal_at timestamptz;
-- Existing terminal orders have unknown transition times; do not invent them.
CREATE OR REPLACE FUNCTION charts_demo_stamp_terminal() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'INSERT' THEN
  IF NEW.status <> 'pending' THEN NEW.terminal_at := clock_timestamp(); ELSE NEW.terminal_at := NULL; END IF;
 ELSIF OLD.status = 'pending' AND NEW.status <> 'pending' THEN
  NEW.terminal_at := clock_timestamp();
 ELSE
  NEW.terminal_at := OLD.terminal_at;
 END IF;
 RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS charts_demo_order_terminal ON charts_demo_orders;
CREATE TRIGGER charts_demo_order_terminal BEFORE INSERT OR UPDATE ON charts_demo_orders FOR EACH ROW EXECUTE FUNCTION charts_demo_stamp_terminal();
COMMIT;
