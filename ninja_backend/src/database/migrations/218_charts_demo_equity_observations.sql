BEGIN;
CREATE TABLE IF NOT EXISTS charts_demo_equity_observations (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL REFERENCES charts_demo_accounts(id),
 generation integer NOT NULL,
 observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 phase text NOT NULL CHECK (phase IN ('before_risk','after_risk')),
 equity numeric(24,8), threshold numeric(24,8) NOT NULL,
 CHECK (equity IS NULL OR equity <> 'NaN'::numeric)
);
CREATE INDEX IF NOT EXISTS charts_demo_equity_observations_account_idx ON charts_demo_equity_observations(account_id,generation,observed_at);
COMMIT;
