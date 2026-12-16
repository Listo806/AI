BEGIN;
CREATE TABLE IF NOT EXISTS analytics_checkout_starts (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 started_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS analytics_ad_spend_daily (
 team_id uuid NOT NULL REFERENCES teams(id), source text NOT NULL CHECK(source=lower(trim(source)) AND source<>''),
 spend_date date NOT NULL, cents bigint NOT NULL CHECK(cents>=0),
 PRIMARY KEY(team_id,source,spend_date)
);
CREATE TABLE IF NOT EXISTS analytics_subscription_cancellations (
 subscription_id uuid NOT NULL REFERENCES subscriptions(id), period_end timestamptz NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(subscription_id,period_end)
);
CREATE OR REPLACE FUNCTION analytics_capture_cancellation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.provider='ecuador_bank' AND NEW.current_period_end IS NOT NULL THEN
  IF NEW.status='canceled' OR NEW.cancel_at_period_end IS TRUE THEN
   INSERT INTO analytics_subscription_cancellations(subscription_id,period_end) VALUES(NEW.id,NEW.current_period_end) ON CONFLICT DO NOTHING;
  ELSIF NEW.status='active' AND NEW.cancel_at_period_end IS NOT TRUE THEN
   DELETE FROM analytics_subscription_cancellations WHERE subscription_id=NEW.id AND period_end=NEW.current_period_end AND period_end>now();
  END IF;
 END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS analytics_capture_cancellation ON subscriptions;
CREATE TRIGGER analytics_capture_cancellation AFTER INSERT OR UPDATE OF status,cancel_at_period_end,current_period_end ON subscriptions FOR EACH ROW EXECUTE FUNCTION analytics_capture_cancellation();
COMMIT;
