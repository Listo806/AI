BEGIN;
-- Legacy evidence deliberately remains ineligible until freshly signed.
ALTER TABLE charts_demo_pass_evidence ADD COLUMN issued_at timestamptz, ADD COLUMN expires_at timestamptz;
ALTER TABLE charts_demo_pass_evidence ADD CONSTRAINT charts_demo_evidence_validity CHECK (
 (issued_at IS NULL AND expires_at IS NULL) OR
 (issued_at IS NOT NULL AND expires_at IS NOT NULL AND issued_at <= verified_at AND verified_at < expires_at AND expires_at <= issued_at + interval '24 hours')
);
COMMIT;
