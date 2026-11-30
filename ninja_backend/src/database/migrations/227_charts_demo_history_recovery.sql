BEGIN;
CREATE TABLE charts_demo_history_recovery_attempts (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 symbol text NOT NULL, attempted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 outcome text NOT NULL CHECK(outcome IN ('received','empty','error')),
 tick_count integer NOT NULL CHECK(tick_count BETWEEN 0 AND 1000),
 oldest_at timestamptz, newest_at timestamptz,
 CHECK ((tick_count=0 AND oldest_at IS NULL AND newest_at IS NULL) OR
 (tick_count>0 AND oldest_at IS NOT NULL AND newest_at IS NOT NULL AND oldest_at<=newest_at))
);
CREATE INDEX charts_demo_history_recovery_symbol_time ON charts_demo_history_recovery_attempts(symbol,attempted_at DESC);
-- Recovery is observational only. A bounded response cannot certify completeness.
COMMIT;
