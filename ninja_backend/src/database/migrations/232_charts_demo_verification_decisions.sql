BEGIN;
CREATE TABLE charts_demo_verification_decisions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 account_id uuid NOT NULL, generation integer NOT NULL, revision text NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES users(id),
 decision text NOT NULL CHECK (decision IN ('hold','release_for_reverification')),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 4000),
 evidence text NOT NULL CHECK (length(btrim(evidence)) BETWEEN 1 AND 12000),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(account_id,generation,revision) REFERENCES charts_demo_verification_queue(account_id,generation,revision)
);
CREATE INDEX charts_demo_verification_decisions_lookup ON charts_demo_verification_decisions(account_id,generation,id DESC);
CREATE TRIGGER charts_demo_verification_decisions_immutable BEFORE UPDATE OR DELETE ON charts_demo_verification_decisions FOR EACH ROW EXECUTE FUNCTION charts_demo_cutoff_decision_immutable();
REVOKE ALL ON charts_demo_verification_decisions FROM PUBLIC;
COMMIT;
