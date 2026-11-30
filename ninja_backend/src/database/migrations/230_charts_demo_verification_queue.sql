CREATE TABLE IF NOT EXISTS charts_demo_verification_queue (
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 generation integer NOT NULL,
 revision text NOT NULL CHECK (revision ~ '^[a-f0-9]{64}$'),
 reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 200),
 first_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 last_seen_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,generation,revision)
);
REVOKE ALL ON charts_demo_verification_queue FROM PUBLIC;
