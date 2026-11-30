BEGIN;
CREATE TABLE IF NOT EXISTS charts_demo_rejections (
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 request_key text NOT NULL, action text NOT NULL, reason text NOT NULL,
 occurred_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(account_id,request_key)
);
COMMIT;
