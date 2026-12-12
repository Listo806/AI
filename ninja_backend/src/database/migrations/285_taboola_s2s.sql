BEGIN;
ALTER TABLE users ADD COLUMN IF NOT EXISTS taboola_click_id text;
CREATE TABLE IF NOT EXISTS taboola_conversion_events (
 customer_id uuid NOT NULL REFERENCES users(id),
 event_name text NOT NULL CHECK(event_name='first_paid_subscription'),
 payment_id text NOT NULL,
 click_id text,
 status text NOT NULL CHECK(status IN ('pending','sending','sent','failed','unknown','skipped')),
 attempt_count integer NOT NULL DEFAULT 0,
 last_response text,
 created_at timestamptz NOT NULL DEFAULT now(),
 attempted_at timestamptz,
 sent_at timestamptz,
 PRIMARY KEY(customer_id,event_name)
);
CREATE INDEX IF NOT EXISTS taboola_pending_idx ON taboola_conversion_events(created_at) WHERE status='pending';
COMMIT;
