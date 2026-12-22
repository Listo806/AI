BEGIN;
-- Explicit operator attestation for sandbox E2E fixtures. This is NOT email
-- verification and must never populate users.email_verified_at. No seed data.
ALTER TABLE datafast_e2e_accounts
  ADD COLUMN IF NOT EXISTS test_identity_email text,
  ADD COLUMN IF NOT EXISTS test_identity_confirmed_at timestamptz;
ALTER TABLE datafast_e2e_accounts
  DROP CONSTRAINT IF EXISTS datafast_e2e_accounts_test_identity_pair_check;
ALTER TABLE datafast_e2e_accounts
  ADD CONSTRAINT datafast_e2e_accounts_test_identity_pair_check CHECK (
    (test_identity_email IS NULL AND test_identity_confirmed_at IS NULL)
    OR (test_identity_email IS NOT NULL AND test_identity_confirmed_at IS NOT NULL
        AND test_identity_email = lower(btrim(test_identity_email))
        AND length(test_identity_email) BETWEEN 3 AND 320)
  );
COMMIT;
