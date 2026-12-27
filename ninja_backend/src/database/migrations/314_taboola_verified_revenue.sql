-- Deploy before backend code. Pause TABOOLA_S2S_ENABLED before applying.
BEGIN;
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS payment_provider text;
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS transaction_id text;
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS revenue numeric(18,4);
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS currency text;
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS account_id integer NOT NULL DEFAULT 2159285;
ALTER TABLE taboola_conversion_events ADD COLUMN IF NOT EXISTS verified_payment_at timestamptz;
ALTER TABLE nuvei_transactions ADD COLUMN IF NOT EXISTS taboola_confirmed_at timestamptz;
-- Historical confirmed base payments block subsequent renewals/acquisitions;
-- do not generate a new conversion from these existing records.
UPDATE nuvei_transactions n SET taboola_confirmed_at=n.created_at
FROM nuvei_subscriptions s
WHERE n.taboola_confirmed_at IS NULL AND s.id=n.subscription_id AND s.user_id=n.user_id
  AND n.amount>0 AND n.status IN ('success','refunded','partially_refunded','refund_pending')
  AND s.plan_key IN ('solo','business','scale','solo-paid','ecommerce')
  AND s.status NOT IN ('pending_activation','payment_failed')
  AND (n.kind='recurring' OR (n.kind='activation' AND s.plan_key IN ('solo-paid','ecommerce')));
-- Columns used by existing legacy webhooks, historically created lazily.
ALTER TABLE users ADD COLUMN IF NOT EXISTS paypal_subscription_id text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS paddle_subscription_id text;
-- Do not automatically send pre-migration pending/ambiguous items; they need a
-- separate reconciliation decision rather than surprise historical conversions.
UPDATE taboola_conversion_events SET status='unknown',
  last_response='Legacy pending/sending event: reconcile before any delivery with revenue'
WHERE status IN ('pending','sending') AND payment_provider IS NULL;
-- Historical rows have only an internal payment UUID. Fill ONLY from authoritative
-- matching records. Never reset a sent/unknown row or synthesize a payment.
UPDATE taboola_conversion_events e
SET payment_provider='ecuador_bank',transaction_id=btrim(b.bank_transaction_reference),
    revenue=b.amount_cents::numeric/100,currency=b.currency,verified_payment_at=b.reviewed_at
FROM cortexa_ec_bank_transfers b
WHERE e.payment_provider IS NULL AND e.payment_id=b.id::text AND e.customer_id=b.user_id
  AND b.status='verified' AND b.offer_type='regular' AND b.reviewed_at IS NOT NULL
  AND b.subscription_id IS NOT NULL AND b.billing_period IN ('monthly','annual')
  AND NULLIF(btrim(b.bank_transaction_reference),'') IS NOT NULL AND b.amount_cents>0;
UPDATE taboola_conversion_events e
SET payment_provider='datafast',transaction_id=o.provider_payment_id,
    revenue=p.amount,currency=p.currency,verified_payment_at=COALESCE(p.payment_date,o.verified_at)
FROM datafast_checkout_orders o JOIN payments p ON p.datafast_order_id=o.id AND p.subscription_id=o.subscription_id
WHERE e.payment_provider IS NULL AND e.payment_id=o.id::text AND e.customer_id=o.user_id
  AND o.environment='production' AND o.e2e_run_id IS NULL AND o.status='activated'
  AND o.verified_at IS NOT NULL AND o.result_code='000.000.000'
  AND NULLIF(o.provider_payment_id,'') IS NOT NULL AND p.status IN ('succeeded','refunded')
  AND p.amount=o.amount_cents::numeric/100 AND p.amount>0 AND p.currency=o.currency;
-- Existing sent rows are not replayed, even if old postback contained no revenue.
-- Preserve all historical entries. Abort on duplicates rather than deleting evidence.
CREATE UNIQUE INDEX IF NOT EXISTS taboola_conversion_transaction_uidx
 ON taboola_conversion_events(payment_provider,(CASE WHEN payment_provider='ecuador_bank' THEN lower(transaction_id) ELSE transaction_id END),event_name)
 WHERE payment_provider IS NOT NULL AND transaction_id IS NOT NULL;
COMMIT;
