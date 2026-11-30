BEGIN;
-- Append-only administrative decisions. A recorded decision alone does not unlock trading.
CREATE TABLE charts_demo_cutoff_decisions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 account_id uuid NOT NULL, generation integer NOT NULL, session_date date NOT NULL,
 reviewer_id uuid NOT NULL REFERENCES users(id),
 decision text NOT NULL CHECK (decision IN ('hold','evidence_reviewed','adjustment_proposed')),
 reason text NOT NULL CHECK (length(btrim(reason))>0),
 evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence)='object' AND evidence <> '{}'::jsonb),
 proposed_adjustment numeric(24,8),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(account_id,generation,session_date) REFERENCES charts_demo_cutoff_reviews(account_id,generation,session_date),
 CHECK ((decision='adjustment_proposed') = (proposed_adjustment IS NOT NULL))
);
CREATE INDEX charts_demo_cutoff_decisions_review_idx ON charts_demo_cutoff_decisions(account_id,generation,session_date,created_at);
CREATE FUNCTION charts_demo_cutoff_decision_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Cutoff review decisions are append-only'; END;
$$;
CREATE TRIGGER charts_demo_cutoff_decision_immutable BEFORE UPDATE OR DELETE ON charts_demo_cutoff_decisions FOR EACH ROW EXECUTE FUNCTION charts_demo_cutoff_decision_immutable();
REVOKE ALL ON charts_demo_cutoff_decisions FROM PUBLIC;
COMMIT;
