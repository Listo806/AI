BEGIN;
CREATE TABLE charts_demo_cutoff_reviews (
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id), generation integer NOT NULL,
 session_date date NOT NULL, cutoff_at timestamptz NOT NULL,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,generation,session_date)
);
ALTER TABLE charts_demo_executions ADD COLUMN assigned_session_date date;
ALTER TABLE charts_demo_ledger ADD COLUMN assigned_session_date date;
-- Review rows represent provisional sessions, not finalized challenge_days.
CREATE INDEX charts_demo_cutoff_reviews_account_idx ON charts_demo_cutoff_reviews(account_id,generation);
COMMIT;
