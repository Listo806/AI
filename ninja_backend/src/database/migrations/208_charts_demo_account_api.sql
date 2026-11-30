BEGIN;
ALTER TABLE charts_demo_accounts ADD COLUMN IF NOT EXISTS creation_key text;
CREATE UNIQUE INDEX IF NOT EXISTS charts_demo_creation_key_idx ON charts_demo_accounts(user_id,creation_key);
COMMIT;
