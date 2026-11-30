BEGIN;
-- Written only by a separately authorized verifier; never by the customer API.
CREATE TABLE charts_demo_pass_evidence (
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 generation integer NOT NULL,
 revision text NOT NULL CHECK (length(revision)=64),
 verifier_reference text NOT NULL CHECK (length(trim(verifier_reference))>0),
 continuous_equity_verified boolean NOT NULL,
 calendar_verified boolean NOT NULL,
 execution_verified boolean NOT NULL,
 observed_breach boolean NOT NULL,
 verified_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 consumed_at timestamptz,
 PRIMARY KEY(account_id,generation,revision)
);
COMMIT;
