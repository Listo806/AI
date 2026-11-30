BEGIN;
ALTER TABLE charts_demo_orders ADD COLUMN IF NOT EXISTS rejection_reason text;
ALTER TABLE charts_demo_executions ADD COLUMN IF NOT EXISTS reason text;
CREATE TABLE IF NOT EXISTS charts_demo_processing_exceptions(account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),subject text NOT NULL,reason text NOT NULL,first_seen timestamptz NOT NULL DEFAULT now(),last_seen timestamptz NOT NULL DEFAULT now(),occurrences bigint NOT NULL DEFAULT 1,PRIMARY KEY(account_id,subject,reason));
COMMIT;
