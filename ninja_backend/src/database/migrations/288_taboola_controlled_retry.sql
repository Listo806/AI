BEGIN;
CREATE TABLE IF NOT EXISTS taboola_retry_audit (
 id bigserial PRIMARY KEY,
 customer_id uuid NOT NULL,
 event_name text NOT NULL,
 previous_status text NOT NULL,
 previous_response text,
 attempt_count integer NOT NULL,
 operator_name text NOT NULL,
 evidence text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(customer_id,event_name) REFERENCES taboola_conversion_events(customer_id,event_name)
);
-- Deliberately not exposed as a public API. Run only as an authorized DB operator.
CREATE OR REPLACE FUNCTION taboola_requeue_verified_failure(p_customer uuid, p_operator text, p_evidence text)
RETURNS boolean LANGUAGE plpgsql AS $$
DECLARE e taboola_conversion_events%ROWTYPE;
BEGIN
 IF length(trim(coalesce(p_operator,'')))=0 OR length(trim(coalesce(p_evidence,'')))<20 THEN
  RAISE EXCEPTION 'Operator and reconciliation evidence required';
 END IF;
 SELECT * INTO e FROM taboola_conversion_events WHERE customer_id=p_customer AND event_name='first_paid_subscription' FOR UPDATE;
 IF NOT FOUND OR e.status NOT IN ('failed','unknown') OR e.attempt_count>=5 OR e.click_id IS NULL THEN RETURN false; END IF;
 INSERT INTO taboola_retry_audit(customer_id,event_name,previous_status,previous_response,attempt_count,operator_name,evidence)
 VALUES(e.customer_id,e.event_name,e.status,e.last_response,e.attempt_count,p_operator,p_evidence);
 UPDATE taboola_conversion_events SET status='pending' WHERE customer_id=e.customer_id AND event_name=e.event_name;
 RETURN true;
END; $$;
REVOKE ALL ON FUNCTION taboola_requeue_verified_failure(uuid,text,text) FROM PUBLIC;
COMMIT;
