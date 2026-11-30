BEGIN;
CREATE TABLE IF NOT EXISTS charts_demo_quote_ticks (
 symbol text NOT NULL, provider_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 bid numeric NOT NULL CHECK(bid>0), ask numeric NOT NULL CHECK(ask>=bid), stale boolean, market_state text,
 PRIMARY KEY(symbol,provider_at,bid,ask)
);
CREATE TABLE IF NOT EXISTS charts_demo_quote_poll_events (
 id bigserial PRIMARY KEY, symbol text NOT NULL, observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 provider_at timestamptz, outcome text NOT NULL CHECK(outcome IN ('received','missing','error'))
);
CREATE INDEX IF NOT EXISTS charts_demo_quote_poll_symbol_time ON charts_demo_quote_poll_events(symbol,observed_at);
-- Unapproved instruments must not be used for new execution.
UPDATE charts_demo_instruments SET enabled=false WHERE specification->'approved' IS DISTINCT FROM 'true'::jsonb;
COMMIT;
