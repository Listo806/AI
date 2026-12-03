BEGIN;
CREATE TABLE charts_challenge_prices(plan text PRIMARY KEY CHECK(plan IN ('foundation','momentum','apex')), amount_cents integer CHECK(amount_cents>0), enabled boolean NOT NULL DEFAULT false, CHECK(NOT enabled OR amount_cents IS NOT NULL));
INSERT INTO charts_challenge_prices(plan) VALUES ('foundation'),('momentum'),('apex');
CREATE TABLE charts_challenge_payments(id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id), plan text NOT NULL REFERENCES charts_challenge_prices(plan), amount_cents integer NOT NULL CHECK(amount_cents>0), status text NOT NULL DEFAULT 'pending_payment' CHECK(status IN ('pending_payment','pending_review','approved','rejected')), bank_reference text, receipt_data bytea, receipt_mime text, account_id uuid UNIQUE, reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, review_note text, created_at timestamptz NOT NULL DEFAULT now(), FOREIGN KEY(account_id,user_id) REFERENCES charts_demo_accounts(id,user_id), CHECK((status='approved')=(account_id IS NOT NULL)));
CREATE UNIQUE INDEX charts_challenge_pending_unique ON charts_challenge_payments(user_id,plan) WHERE status IN ('pending_payment','pending_review');
CREATE UNIQUE INDEX charts_challenge_reference_unique ON charts_challenge_payments(lower(bank_reference)) WHERE status IN ('pending_review','approved');
COMMIT;
