CREATE TABLE IF NOT EXISTS datafast_recurring_consent_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), subscription_id uuid NOT NULL REFERENCES subscriptions(id), user_id uuid NOT NULL REFERENCES users(id), action text NOT NULL CHECK(action IN ('enabled','disabled')), quote jsonb, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS datafast_consent_events_subscription_idx ON datafast_recurring_consent_events(subscription_id,created_at);
