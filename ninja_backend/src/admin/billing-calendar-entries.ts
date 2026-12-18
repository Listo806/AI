// One live projection for month tiles, day counters, list and forecast.
// No calendar copies are inserted by a webhook or polling request.
// Legacy timestamp columns in subscriptions/payments are UTC. Provider-side
// timestamptz fields and calendar date comparisons explicitly use UTC.
export const LIVE_BILLING_ENTRIES = `
WITH base AS (
  SELECT s.*, COALESCE(n.user_id,t.owner_id) AS owner_id, u.name AS customer_name, u.email,
         COALESCE(u.selected_plan,u.plan,sp.name) AS plan, u.billing_cycle,
         sp.price AS plan_price,
         n.id AS nuvei_id, n.status AS nuvei_status, n.next_billing_date,
         n.email AS nuvei_email, n.monthly_amount, n.currency AS nuvei_currency,
         n.plan_key AS nuvei_plan, n.cancel_at_period_end AS nuvei_cancel,
         a.enabled AS datafast_enabled, o.amount_cents AS datafast_cents,
         o.currency AS datafast_currency,
         d.scheduled_at AS bank_date, bank.plan_key AS bank_plan, t.subscription_id AS current_subscription_id,
         (SELECT count(*) * 67 FROM team_addon_history h
            WHERE h.team_id=s.team_id AND h.addon_key='seat' AND h.disabled_at IS NULL) AS seat_amount
    FROM subscriptions s
    JOIN teams t ON t.id=s.team_id
    LEFT JOIN nuvei_subscriptions n ON n.id=s.nuvei_subscription_id AND s.provider='nuvei'
    LEFT JOIN users u ON u.id=COALESCE(n.user_id,t.owner_id)
    LEFT JOIN subscription_plans sp ON sp.id=s.plan_id
    LEFT JOIN datafast_recurring_agreements a ON a.subscription_id=s.id
    LEFT JOIN datafast_checkout_orders o ON o.id=a.source_order_id AND o.environment='production' AND o.status='activated'
    LEFT JOIN billing_calendar_bank_dates d ON d.subscription_id=s.id AND d.period_end=s.current_period_end
    LEFT JOIN LATERAL (SELECT x.plan_key FROM cortexa_ec_bank_transfers x WHERE x.subscription_id=s.id
      AND x.status='verified' AND x.offer_type IN ('regular','trial') ORDER BY x.reviewed_at DESC NULLS LAST,x.id DESC LIMIT 1) bank ON s.provider='ecuador_bank'
), paddle_event AS (
  -- The webhook ledger is also the source for failed transactions that the
  -- older payment mirror does not persist. Choose one confirmed state per txn.
  SELECT DISTINCT ON (w.payload#>>'{data,id}')
         w.payload->'data' AS data, w.event_type,
         COALESCE(w.processed_at,w.created_at) AS happened_at
    FROM webhook_events w
   WHERE w.provider='paddle'
     AND w.event_type IN ('transaction.completed','transaction.paid','transaction.payment_failed','transaction.past_due')
     AND w.payload#>>'{data,id}' IS NOT NULL
   ORDER BY w.payload#>>'{data,id}',
     CASE WHEN w.event_type IN ('transaction.completed','transaction.paid') THEN 0 ELSE 1 END,
     COALESCE(w.processed_at,w.created_at) DESC, w.id DESC
), paddle_transactions AS (
  SELECT 'paddle:'||(e.data->>'id') AS entry_id, b.id AS subscription_id,
         CASE WHEN e.data->>'origin' IN ('subscription_recurring','subscription_charge')
                THEN COALESCE(NULLIF(e.data#>>'{billing_period,starts_at}','')::timestamptz,
                              NULLIF(e.data->>'billed_at','')::timestamptz,e.happened_at)
              ELSE COALESCE(NULLIF(e.data->>'billed_at','')::timestamptz,
                            NULLIF(e.data->>'created_at','')::timestamptz,e.happened_at) END AS due_at,
         CASE WHEN p.status='refunded' THEN 'canceled'
              WHEN e.event_type IN ('transaction.completed','transaction.paid') THEN 'paid'
              WHEN e.event_type='transaction.past_due' THEN 'past_due' ELSE 'failed' END AS billing_status,
         COALESCE(CASE WHEN COALESCE(e.data#>>'{details,totals,grand_total}',e.data#>>'{details,totals,total}') ~ '^[0-9]+$'
                THEN COALESCE(e.data#>>'{details,totals,grand_total}',e.data#>>'{details,totals,total}')::numeric / 100 END,
                p.amount) AS amount,
         COALESCE(e.data->>'currency_code',p.currency,'USD') AS currency,
         p.id::text AS payment_id, e.data->>'id' AS paddle_transaction_id,
         false AS is_current, e.data->>'origin' AS origin
    FROM paddle_event e
    LEFT JOIN payments p ON p.paddle_transaction_id=e.data->>'id'
    JOIN base b ON b.id=p.subscription_id OR (p.id IS NULL AND b.paddle_subscription_id=e.data->>'subscription_id')
), paddle_rows AS (
  SELECT entry_id,subscription_id,due_at,billing_status,amount,currency,payment_id,paddle_transaction_id,is_current
  FROM (
    SELECT tx.*, row_number() OVER (
      PARTITION BY subscription_id, CASE WHEN origin='subscription_recurring'
        THEN 'renewal:'||(due_at AT TIME ZONE 'UTC')::date::text ELSE entry_id END
      ORDER BY CASE billing_status WHEN 'paid' THEN 0 WHEN 'canceled' THEN 1 WHEN 'past_due' THEN 2 ELSE 3 END,due_at DESC,entry_id
    ) AS rn FROM paddle_transactions tx
  ) q WHERE rn=1
), bank_history AS (
  SELECT x.*, lag(x.entitlement_period_end) OVER
          (PARTITION BY x.subscription_id ORDER BY x.reviewed_at,x.id) AS previous_end
    FROM cortexa_ec_bank_transfers x
   WHERE x.subscription_id IS NOT NULL AND x.status='verified'
     AND x.offer_type IN ('regular','trial') AND x.reviewed_at IS NOT NULL
), bank_rows AS (
  SELECT 'bank:'||x.id AS entry_id, x.subscription_id,
         COALESCE(d.scheduled_at,x.previous_end,x.reviewed_at) AS due_at,
         CASE WHEN COALESCE(r.refunded,0)>=x.amount_cents THEN 'canceled' ELSE 'paid' END AS billing_status,
         x.amount_cents::numeric/100 AS amount, x.currency,
         x.id::text AS payment_id,NULL::text AS paddle_transaction_id,false AS is_current
    FROM bank_history x
    LEFT JOIN billing_calendar_bank_dates d ON d.subscription_id=x.subscription_id
      AND d.period_end=x.previous_end AT TIME ZONE 'UTC'
    LEFT JOIN LATERAL (SELECT sum(amount_cents) AS refunded FROM crm_bank_refunds WHERE transfer_id=x.id) r ON true
), datafast_rows AS (
  SELECT 'datafast:'||r.id AS entry_id,r.subscription_id,r.period_end AT TIME ZONE 'UTC' AS due_at,
         CASE WHEN r.status='paid' THEN 'paid' WHEN r.status='review_required' THEN 'past_due'
              WHEN r.period_end < now() AT TIME ZONE 'UTC' THEN 'past_due' ELSE 'scheduled' END AS billing_status,
         r.amount_cents::numeric/100 AS amount,'USD'::text AS currency,
         p.id::text AS payment_id,NULL::text AS paddle_transaction_id,false AS is_current
    FROM datafast_renewals r LEFT JOIN payments p ON p.datafast_renewal_id=r.id
), nuvei_history AS (
  -- An activation has its own payment. Recurring retries share one logical
  -- renewal until a successful charge closes that renewal.
  SELECT t.*, COALESCE(b.id,ns.id) AS local_id,
         count(*) FILTER (WHERE t.status IN ('success','partially_refunded','refunded','refund_pending')) OVER (
           PARTITION BY t.subscription_id,t.kind ORDER BY t.created_at,t.id
           ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS cycle_no
    FROM nuvei_transactions t JOIN nuvei_subscriptions ns ON ns.id=t.subscription_id
    LEFT JOIN base b ON b.nuvei_id=ns.id AND b.provider='nuvei'
   WHERE t.kind IN ('activation','recurring')
     AND t.status IN ('success','partially_refunded','refunded','refund_pending','failed','failure','declined','pending','unconfirmed','error','refund_pending')
), nuvei_grouped AS (
  SELECT h.*, min(CASE WHEN h.kind='recurring' AND h.period_key ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
                      THEN h.period_key::date::timestamp AT TIME ZONE 'UTC' ELSE h.created_at END)
           OVER (PARTITION BY h.subscription_id,h.kind,h.cycle_no) AS due_at,
         row_number() OVER (PARTITION BY h.subscription_id,h.kind,h.cycle_no
           ORDER BY CASE WHEN h.status IN ('success','partially_refunded','refunded','refund_pending') THEN 0 ELSE 1 END,h.created_at DESC,h.id DESC) AS rn
    FROM nuvei_history h
), nuvei_rows AS (
  SELECT 'nuvei:'||n.subscription_id||':'||n.kind||':'||n.cycle_no AS entry_id,n.local_id AS subscription_id,n.due_at,
         CASE WHEN n.status IN ('success','partially_refunded','refund_pending') THEN 'paid' WHEN n.status='refunded' THEN 'canceled'
              WHEN n.status IN ('pending','unconfirmed') THEN 'past_due' ELSE 'failed' END AS billing_status,
         n.amount,n.currency,n.id::text AS payment_id,NULL::text AS paddle_transaction_id,false AS is_current
    FROM nuvei_grouped n WHERE n.rn=1
), payment_rows AS (
  SELECT 'payment:'||p.id AS entry_id,p.subscription_id,
         COALESCE(p.payment_date,p.created_at) AT TIME ZONE 'UTC' AS due_at,
         CASE WHEN p.status IN ('paid','succeeded','completed') THEN 'paid'
              WHEN p.status='past_due' THEN 'past_due' WHEN p.status IN ('refunded','canceled') THEN 'canceled'
              ELSE 'failed' END AS billing_status,
         p.amount,COALESCE(p.currency,'USD') AS currency,p.id::text AS payment_id,p.paddle_transaction_id,false AS is_current
    FROM payments p JOIN base b ON b.id=p.subscription_id
   WHERE p.status IN ('paid','succeeded','completed','failed','declined','past_due','refunded','canceled')
     AND p.datafast_renewal_id IS NULL
     AND b.provider NOT IN ('ecuador_bank','nuvei')
     AND NOT EXISTS (SELECT 1 FROM paddle_transactions x WHERE x.paddle_transaction_id=p.paddle_transaction_id)
), history AS (
  SELECT * FROM paddle_rows UNION ALL SELECT * FROM bank_rows UNION ALL
  SELECT * FROM datafast_rows UNION ALL SELECT * FROM nuvei_rows UNION ALL SELECT * FROM payment_rows
), candidate AS (
  SELECT b.id AS subscription_id,
         CASE WHEN b.provider='nuvei' THEN b.next_billing_date
              WHEN b.provider='ecuador_bank' THEN COALESCE(b.bank_date,b.current_period_end AT TIME ZONE 'UTC')
              WHEN b.provider='paddle' AND pe.changed_at>b.updated_at AND pe.data ? 'next_billed_at'
                THEN NULLIF(pe.data->>'next_billed_at','')::timestamptz
              ELSE b.current_period_end AT TIME ZONE 'UTC' END AS due_at,
         CASE WHEN b.provider='ecuador_bank' AND b.bank_recurring_cents>0 THEN round(b.bank_recurring_cents*1.15)/100
              WHEN b.provider='ecuador_bank' AND b.bank_recurring_cents=0 THEN round(1.15*CASE lower(b.bank_plan)
                WHEN 'solo' THEN 12700 WHEN 'business' THEN 29700 WHEN 'team' THEN 29700 WHEN 'scale' THEN 49700 WHEN 'growth' THEN 49700 END)/100
              WHEN b.provider='nuvei' THEN b.monthly_amount+CASE WHEN b.nuvei_plan='ecommerce' THEN 0 ELSE b.seat_amount END
              WHEN b.provider='datafast' THEN b.datafast_cents::numeric/100
              WHEN b.provider='paddle' THEN COALESCE(quote.amount,q.amount,b.plan_price)
              ELSE b.plan_price END AS amount,
         CASE WHEN b.provider='nuvei' THEN COALESCE(b.nuvei_currency,'USD')
              WHEN b.provider='datafast' THEN COALESCE(b.datafast_currency,'USD')
              WHEN b.provider='paddle' THEN COALESCE(quote.currency,q.currency,'USD') ELSE 'USD' END AS currency,
         CASE WHEN b.provider='nuvei' THEN b.nuvei_status ELSE b.status END AS sub_status
    FROM base b
    LEFT JOIN LATERAL (
      SELECT w.payload->'data' AS data, COALESCE(w.processed_at,w.created_at) AS changed_at
      FROM webhook_events w WHERE w.provider='paddle' AND w.event_type LIKE 'subscription.%'
        AND w.payload#>>'{data,id}'=b.paddle_subscription_id
      ORDER BY COALESCE(w.processed_at,w.created_at) DESC,w.id DESC LIMIT 1
    ) pe ON b.provider='paddle'
    LEFT JOIN LATERAL (
      SELECT sum((i#>>'{price,unit_price,amount}')::numeric *
                  CASE WHEN i->>'quantity' ~ '^[0-9]+$' THEN (i->>'quantity')::numeric ELSE 1 END)/100 AS amount,
             min(i#>>'{price,unit_price,currency_code}') AS currency
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(pe.data->'items')='array' THEN pe.data->'items' ELSE '[]'::jsonb END) i
      WHERE i#>>'{price,unit_price,amount}' ~ '^[0-9]+$' AND i#>'{price,billing_cycle}' IS NOT NULL
        AND i#>'{price,billing_cycle}' <> 'null'::jsonb
      HAVING count(DISTINCT i#>>'{price,unit_price,currency_code}')=1
    ) quote ON b.provider='paddle'
    LEFT JOIN LATERAL (
      -- Confirmed recurring charge is a better forecast than a hard-coded
      -- price. A plan catalog price is only a fallback; missing prices stay null.
      SELECT h.amount,h.currency FROM history h
      JOIN paddle_event e ON e.data->>'id'=h.paddle_transaction_id
      WHERE h.subscription_id=b.id AND h.billing_status='paid'
        AND e.data->>'origin' IN ('subscription_recurring','subscription_charge')
      ORDER BY h.due_at DESC LIMIT 1
    ) q ON b.provider='paddle'
   WHERE ((b.provider='nuvei' AND b.nuvei_status IN ('active','trialing','past_due'))
          OR (b.provider<>'nuvei' AND b.status IN ('active','trialing','past_due') AND NOT COALESCE(b.cancel_at_period_end,false)))
     AND (b.provider <> 'paddle' OR
       (COALESCE(pe.data#>>'{scheduled_change,action}','') NOT IN ('cancel','pause') AND
        COALESCE(pe.data->>'status','active') NOT IN ('paused','canceled')))
     AND (b.provider <> 'nuvei' OR (b.nuvei_status IN ('active','trialing','past_due') AND NOT COALESCE(b.nuvei_cancel,false)))
     AND (b.provider <> 'datafast' OR (b.datafast_enabled AND b.datafast_cents IS NOT NULL))
     AND (b.provider <> 'ecuador_bank' OR b.current_subscription_id=b.id)
), scheduled_rows AS (
  SELECT 'next:'||c.subscription_id AS entry_id,c.subscription_id,c.due_at,
         CASE WHEN c.sub_status='past_due' OR c.due_at < now() THEN 'past_due' ELSE 'scheduled' END AS billing_status,
         c.amount,c.currency,NULL::text AS payment_id,NULL::text AS paddle_transaction_id,true AS is_current
    FROM candidate c JOIN base b ON b.id=c.subscription_id
   WHERE c.due_at IS NOT NULL AND NOT EXISTS (
     SELECT 1 FROM history h WHERE h.subscription_id=c.subscription_id
       AND ((h.due_at AT TIME ZONE 'UTC')::date=(c.due_at AT TIME ZONE 'UTC')::date
       OR (b.provider='nuvei' AND b.nuvei_status='past_due' AND h.billing_status IN ('failed','past_due')
           AND h.due_at>COALESCE((SELECT max(h2.due_at) FROM history h2 WHERE h2.subscription_id=b.id AND h2.billing_status='paid'),'-infinity'::timestamptz)))
   )
), combined AS (
  SELECT * FROM history UNION ALL SELECT * FROM scheduled_rows
), workspace_entries AS (
  SELECT 'workspace:'||c.id||':'||v.period_start AS entry_id,c.id AS subscription_id,v.period_start AS due_at,
         CASE WHEN v.status='paid' THEN 'paid' WHEN v.status='void' THEN 'canceled'
              WHEN v.status='failed' THEN 'failed' WHEN v.period_start<now() THEN 'past_due' ELSE 'scheduled' END AS billing_status,
         (v.subtotal_cents+v.tax_cents)::numeric/100 AS amount,v.currency,v.id::text AS payment_id,
         NULL::text AS paddle_transaction_id,false AS is_current,
         t.owner_id AS customer_id,u.name AS customer_name,u.email,c.workspace_type AS plan,
         'monthly'::text AS billing_cycle,c.provider,NULL::text AS paddle_subscription_id,
         NULL::text AS paddle_customer_id,'workspace'::text AS source
    FROM workspace_recurring_cycles v JOIN workspace_recurring_contracts c ON c.id=v.contract_id
    JOIN teams t ON t.id=c.team_id LEFT JOIN users u ON u.id=t.owner_id
  UNION ALL
  SELECT 'workspace-next:'||c.id,c.id,c.next_billing_at,
         CASE WHEN c.status='past_due' OR c.next_billing_at<now() THEN 'past_due' ELSE 'scheduled' END,
         CASE WHEN c.provider='ecuador_bank' THEN round(c.monthly_cents*1.15)/100 ELSE c.monthly_cents::numeric/100 END,
         c.currency,NULL::text,NULL::text,true,t.owner_id,u.name,u.email,c.workspace_type,
         'monthly',c.provider,NULL::text,NULL::text,'workspace'
    FROM workspace_recurring_contracts c JOIN teams t ON t.id=c.team_id LEFT JOIN users u ON u.id=t.owner_id
   WHERE c.status IN ('active','past_due') AND c.next_billing_at IS NOT NULL
     AND NOT EXISTS(SELECT 1 FROM workspace_recurring_cycles v WHERE v.contract_id=c.id AND v.period_start=c.next_billing_at)
), native_nuvei AS (
  SELECT n.*,COALESCE(n.user_id,t.owner_id) AS customer_id,
         u.name AS customer_name,COALESCE(NULLIF(n.email,''),u.email) AS billing_email,
         (SELECT count(*)*67 FROM team_addon_history h WHERE h.team_id=n.team_id
            AND h.addon_key='seat' AND h.disabled_at IS NULL) AS extra_seats
    FROM nuvei_subscriptions n
    LEFT JOIN teams t ON t.id=n.team_id
    LEFT JOIN users u ON u.id=COALESCE(n.user_id,t.owner_id)
   WHERE NOT EXISTS(SELECT 1 FROM base b WHERE b.nuvei_id=n.id AND b.provider='nuvei')
), native_nuvei_entries AS (
  SELECT h.entry_id,NULL::uuid AS subscription_id,h.due_at,h.billing_status,h.amount,h.currency,
         h.payment_id,h.paddle_transaction_id,false AS is_current,
         n.customer_id,n.customer_name,n.billing_email AS email,n.plan_key AS plan,COALESCE(to_jsonb(n)->>'billing_cycle','monthly') AS billing_cycle,
         'nuvei'::text AS provider,NULL::text AS paddle_subscription_id,NULL::text AS paddle_customer_id,
         'nuvei_native'::text AS source
    FROM nuvei_rows h JOIN native_nuvei n ON n.id=h.subscription_id
  UNION ALL
  SELECT 'nuvei-native-next:'||n.id,NULL::uuid,n.next_billing_date,
         CASE WHEN n.status='past_due' OR n.next_billing_date<now() THEN 'past_due' ELSE 'scheduled' END,
         n.monthly_amount+CASE WHEN n.plan_key='ecommerce' THEN 0 ELSE n.extra_seats END,n.currency,
         NULL::text,NULL::text,true,n.customer_id,n.customer_name,n.billing_email,n.plan_key,COALESCE(to_jsonb(n)->>'billing_cycle','monthly'),
         'nuvei',NULL::text,NULL::text,'nuvei_native'
    FROM native_nuvei n WHERE n.status IN ('active','trialing','past_due') AND n.next_billing_date IS NOT NULL
     AND NOT COALESCE(n.cancel_at_period_end,false)
     AND NOT EXISTS(SELECT 1 FROM nuvei_rows h WHERE h.subscription_id=n.id AND
       ((h.due_at AT TIME ZONE 'UTC')::date=(n.next_billing_date AT TIME ZONE 'UTC')::date
        OR (n.status='past_due' AND h.billing_status IN ('failed','past_due') AND h.due_at>
          COALESCE((SELECT max(h2.due_at) FROM nuvei_rows h2 WHERE h2.subscription_id=n.id AND h2.billing_status='paid'),'-infinity'::timestamptz))))
), legacy_bank_entries(entry_id,subscription_id,due_at,billing_status,amount,currency,payment_id,paddle_transaction_id,is_current,
  customer_id,customer_name,email,plan,billing_cycle,provider,paddle_subscription_id,paddle_customer_id,source) AS (
  -- Verified money before the CRM mirror/backfill existed is real history.
  -- Its verification date is known; no renewal date or subscription is invented.
  SELECT 'bank-legacy:'||x.id,NULL::uuid,x.reviewed_at,'paid'::text,x.amount_cents::numeric/100,x.currency,
         x.id::text,NULL::text,false,x.user_id,u.name,u.email,x.plan_key,x.billing_period,
         'ecuador_bank'::text,NULL::text,NULL::text,'bank_legacy'::text
    FROM cortexa_ec_bank_transfers x LEFT JOIN users u ON u.id=x.user_id
   WHERE x.status='verified' AND x.reviewed_at IS NOT NULL AND x.offer_type IN ('regular','trial')
     AND (x.subscription_id IS NULL OR NOT EXISTS(SELECT 1 FROM base b WHERE b.id=x.subscription_id))
     AND COALESCE((SELECT sum(r.amount_cents) FROM crm_bank_refunds r WHERE r.transfer_id=x.id),0)<x.amount_cents
), all_entries AS (
  SELECT x.*, b.owner_id AS customer_id,b.customer_name,COALESCE(b.nuvei_email,b.email) AS email,
         b.plan,b.billing_cycle,b.provider,b.paddle_subscription_id,b.paddle_customer_id,'subscription'::text AS source
    FROM combined x JOIN base b ON b.id=x.subscription_id
  UNION ALL SELECT * FROM workspace_entries
  UNION ALL SELECT * FROM native_nuvei_entries
  UNION ALL SELECT * FROM legacy_bank_entries
)
SELECT *, (due_at AT TIME ZONE 'UTC')::date::text AS date
  FROM all_entries
 WHERE billing_status <> 'canceled' AND due_at >= ($1::date::timestamp AT TIME ZONE 'UTC')
   AND due_at < ($2::date::timestamp AT TIME ZONE 'UTC')
 ORDER BY due_at,entry_id
`;

export const CAN_REMIND = new Set(['scheduled','failed','past_due']);
