BEGIN;
ALTER TABLE charts_demo_ledger DROP CONSTRAINT charts_demo_ledger_kind_check;
ALTER TABLE charts_demo_ledger ADD CONSTRAINT charts_demo_ledger_kind_check CHECK(kind IN ('deposit','withdrawal','realized','commission','swap','reset','review_adjustment'));
CREATE TABLE charts_demo_cutoff_resolutions (
 account_id uuid NOT NULL, generation integer NOT NULL, session_date date NOT NULL,
 decision_id uuid NOT NULL UNIQUE REFERENCES charts_demo_cutoff_decisions(id),
 adjustment numeric(24,8) NOT NULL, closing_balance numeric(24,8) NOT NULL,
 threshold numeric(24,8) NOT NULL, resolved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(account_id,generation,session_date),
 FOREIGN KEY(account_id,generation,session_date) REFERENCES charts_demo_cutoff_reviews(account_id,generation,session_date)
);
CREATE TRIGGER charts_demo_cutoff_resolution_immutable BEFORE UPDATE OR DELETE ON charts_demo_cutoff_resolutions FOR EACH ROW EXECUTE FUNCTION charts_demo_cutoff_decision_immutable();
REVOKE ALL ON charts_demo_cutoff_resolutions FROM PUBLIC;
COMMIT;
