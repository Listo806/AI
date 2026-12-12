BEGIN;
ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS taboola_click_id text;
COMMIT;
