BEGIN;
-- An operator may explicitly declare a pre-existing database to be TEST ONLY.
-- No run is enrolled or enabled by this migration; default remains dedicated-name mode.
ALTER TABLE datafast_e2e_environment
  ADD COLUMN IF NOT EXISTS existing_test_database boolean NOT NULL DEFAULT false;
ALTER TABLE datafast_e2e_environment
  DROP CONSTRAINT IF EXISTS datafast_e2e_environment_database_name_check;
ALTER TABLE datafast_e2e_environment
  ADD CONSTRAINT datafast_e2e_environment_database_name_check CHECK (
    (NOT existing_test_database AND database_name ~ '^cortexa_datafast_e2e_[a-z0-9_]+$')
    OR (existing_test_database AND database_name ~ '^[a-z0-9_]{1,63}$' AND database_name !~ '^cortexa_datafast_e2e_[a-z0-9_]+$')
  );
COMMIT;
