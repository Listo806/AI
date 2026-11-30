BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
ALTER TABLE charts_demo_orders ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
ALTER TABLE charts_demo_positions ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
ALTER TABLE charts_demo_executions ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
ALTER TABLE charts_demo_ledger ADD COLUMN IF NOT EXISTS generation integer NOT NULL DEFAULT 0;
ALTER TABLE charts_demo_ledger DROP CONSTRAINT IF EXISTS charts_demo_ledger_kind_check;
ALTER TABLE charts_demo_ledger ADD CONSTRAINT charts_demo_ledger_kind_check CHECK(kind IN ('deposit','withdrawal','realized','commission','swap','reset'));
CREATE TABLE IF NOT EXISTS charts_demo_resets(account_id uuid NOT NULL REFERENCES charts_demo_accounts(id), generation integer NOT NULL, previous_balance numeric(24,8) NOT NULL, restored_balance numeric(24,8) NOT NULL, occurred_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,generation));
INSERT INTO charts_demo_instruments(symbol,specification,enabled) VALUES
('USDJPY','{"contractSize":100000,"tickSize":0.001,"tickValue":100,"pricePrecision":3,"quoteCurrency":"JPY","baseCurrency":"USD","approved":true,"commissionPerLotPerSide":0,"swapPolicy":"none"}',false),
('GBPJPY','{"contractSize":100000,"tickSize":0.001,"tickValue":100,"pricePrecision":3,"quoteCurrency":"JPY","baseCurrency":"GBP","approved":true,"commissionPerLotPerSide":0,"swapPolicy":"none"}',false),
('XAUUSD','{"contractSize":100,"tickSize":0.01,"tickValue":1,"pricePrecision":2,"quoteCurrency":"USD","baseCurrency":"XAU","approved":true,"commissionPerLotPerSide":0,"swapPolicy":"none"}',false),
('XAGUSD','{"contractSize":5000,"tickSize":0.001,"tickValue":5,"pricePrecision":3,"quoteCurrency":"USD","baseCurrency":"XAG","approved":true,"commissionPerLotPerSide":0,"swapPolicy":"none"}',false)
ON CONFLICT(symbol) DO NOTHING;
-- Stamp new records with current account lifecycle, including records from existing execution code.
CREATE OR REPLACE FUNCTION charts_demo_stamp_generation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN SELECT generation INTO NEW.generation FROM charts_demo_accounts WHERE id=NEW.account_id; RETURN NEW; END $$;
DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['charts_demo_orders','charts_demo_positions','charts_demo_executions','charts_demo_ledger'] LOOP EXECUTE format('DROP TRIGGER IF EXISTS demo_generation ON %I',t); EXECUTE format('CREATE TRIGGER demo_generation BEFORE INSERT ON %I FOR EACH ROW EXECUTE FUNCTION charts_demo_stamp_generation()',t); END LOOP; END $$;
COMMIT;
