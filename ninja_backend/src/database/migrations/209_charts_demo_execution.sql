BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS leverage integer NOT NULL DEFAULT 100 CHECK(leverage IN (1,10,20,30,50,100,200,500));
CREATE TABLE IF NOT EXISTS charts_demo_commands(account_id uuid NOT NULL REFERENCES charts_demo_accounts(id), request_key text NOT NULL, payload jsonb NOT NULL, result jsonb NOT NULL, PRIMARY KEY(account_id,request_key));
ALTER TABLE charts_demo_positions ADD COLUMN IF NOT EXISTS execution_spec jsonb;
COMMIT;
