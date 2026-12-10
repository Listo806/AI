BEGIN;
ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS offer_type text NOT NULL DEFAULT 'regular';
ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'monthly';
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_provider_check;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_provider_check CHECK (provider IN ('stripe','paypal','paddle','manual','nuvei','ecuador_bank'));
-- Only uniquely attributable, verified payments matching the current period and known price.
WITH candidates AS (
 SELECT s.id AS sid, b.id AS bid, s.current_period_end, b.billing_period,
 CASE WHEN b.offer_type='trial' THEN 0 ELSE round(b.amount_cents / 1.15)::int END AS recurring,
 count(*) OVER (PARTITION BY s.id) AS matches,
 count(*) OVER (PARTITION BY b.id) AS payment_matches
 FROM subscriptions s JOIN teams t ON t.subscription_id=s.id AND t.id=s.team_id
 JOIN cortexa_ec_bank_transfers b ON b.user_id=t.owner_id
 WHERE s.provider='ecuador_bank' AND s.status='active' AND s.current_period_end>now()
 AND s.bank_recurring_cents IS NULL AND b.status='verified' AND b.currency='USD'
 AND b.bank_transaction_reference IS NOT NULL AND b.reviewed_at IS NOT NULL
 AND abs(extract(epoch FROM (b.reviewed_at-s.current_period_start))) <= 300
 AND (b.subscription_id IS NULL OR b.subscription_id=s.id)
 AND NOT EXISTS (SELECT 1 FROM crm_bank_refunds r WHERE r.transfer_id=b.id)
 AND ((b.offer_type='regular' AND b.billing_period='monthly' AND b.amount_cents=round(1.15 * CASE b.plan_key WHEN 'solo' THEN 12700 WHEN 'business' THEN 29700 WHEN 'scale' THEN 49700 END))
 OR (b.offer_type='regular' AND b.billing_period='annual' AND b.plan_key='solo' AND b.amount_cents=92460)
 OR (b.offer_type='trial' AND b.billing_period='monthly' AND b.amount_cents=round(1.15 * CASE b.plan_key WHEN 'solo' THEN 1100 WHEN 'business' THEN 2200 WHEN 'scale' THEN 3300 END)))
 AND NOT EXISTS (SELECT 1 FROM team_addon_history h WHERE h.team_id=t.id AND h.addon_key='seat' AND h.disabled_at IS NULL)
), updated AS (
 UPDATE subscriptions s SET bank_recurring_cents=c.recurring,bank_billing_period=c.billing_period,updated_at=now()
 FROM candidates c WHERE s.id=c.sid AND c.matches=1 AND c.payment_matches=1
 RETURNING s.id
)
UPDATE cortexa_ec_bank_transfers b SET subscription_id=c.sid,entitlement_period_end=c.current_period_end
FROM candidates c JOIN updated u ON u.id=c.sid WHERE b.id=c.bid;
COMMIT;
