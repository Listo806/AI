BEGIN;
-- A bank payment is manual. Moving its collection appointment must NOT move
-- subscriptions.current_period_end (paid-through entitlement), or charge a card.
-- Each override is tied to the original billing period and automatically stops
-- applying when that period renews. History continues to use the same date.
CREATE TABLE IF NOT EXISTS billing_calendar_bank_dates (
  subscription_id uuid NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
  period_end timestamp NOT NULL,
  scheduled_at timestamptz NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, period_end)
);
COMMIT;
