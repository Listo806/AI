import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import type { PoolClient } from 'pg';
import { allowedTestCustomer, normalizePayment, paddleSubscriptionPayment, paypalFirstRegularPayment, postbackUrl, responseStatus, TABOOLA_ACCOUNT_ID, TABOOLA_EVENT, validTaboolaClick } from './taboola-conversion';
export { validTaboolaClick } from './taboola-conversion';

type Provider = 'ecuador_bank'|'datafast'|'nuvei'|'paddle'|'paypal';
type Candidate = {payment_id:string; transaction_id:string; revenue:string; currency:string; click_id:string|null; paid_at:Date|string};

// Existing paid history includes refunded transactions: another acquisition
// must not be counted when a customer changes gateway, returns or upgrades.
// This function must run under the customer-row lock, with the payment committed
// or written in the same DB transaction. The matching current row is excluded.
async function priorPayment(client:PoolClient,userId:string,provider:Provider,paymentId:string,transactionId:string,paidAt:Date|string) {
  return !!(await client.query(`SELECT (
    EXISTS(SELECT 1 FROM cortexa_ec_bank_transfers b
      WHERE b.user_id=$1 AND b.offer_type='regular' AND b.status='verified' AND b.amount_cents>0
        AND b.billing_period IN ('monthly','annual') AND COALESCE(b.reviewed_at,b.created_at,'-infinity'::timestamptz)<$5::timestamptz AND NOT ($2='ecuador_bank' AND b.id::text=$3))
    OR EXISTS(SELECT 1 FROM nuvei_transactions n JOIN nuvei_subscriptions ns ON ns.id=n.subscription_id AND ns.user_id=n.user_id
      WHERE n.user_id=$1 AND n.amount>0 AND ns.plan_key IN ('solo','business','scale','solo-paid','ecommerce')
        AND n.status IN ('success','refunded','partially_refunded','refund_pending')
        AND (n.kind='recurring' OR (n.kind='activation' AND ns.plan_key IN ('solo-paid','ecommerce')))
        AND n.taboola_confirmed_at IS NOT NULL AND n.taboola_confirmed_at<$5::timestamptz AND NOT ($2='nuvei' AND n.id::text=$3))
    OR EXISTS(SELECT 1 FROM payments p JOIN subscriptions s ON s.id=p.subscription_id JOIN teams t ON t.id=s.team_id
      LEFT JOIN datafast_checkout_orders d ON d.id=p.datafast_order_id
      WHERE t.owner_id=$1 AND p.amount>0 AND p.status IN ('succeeded','completed','refunded')
        AND COALESCE(p.payment_date,p.created_at,'-infinity'::timestamp)<$5::timestamptz
        AND (d.id IS NULL OR (d.environment='production' AND d.e2e_run_id IS NULL))
        AND NOT (s.provider='paddle' AND EXISTS(
          SELECT 1 FROM webhook_events w WHERE w.provider='paddle' AND w.event_type IN ('transaction.paid','transaction.completed')
            AND w.payload->'data'->>'id'=p.paddle_transaction_id AND (
              NULLIF(w.payload->'data'->>'subscription_id','') IS NULL OR
              w.payload->'data'->>'origin' IN ('subscription_charge','subscription_payment_method_change','subscription_update') OR
              w.payload->'data'->'billing_period' IS NULL OR w.payload->'data'->'billing_period'='null'::jsonb)))
        AND NOT ($2='datafast' AND COALESCE(p.datafast_order_id::text,'')=$3)
        AND NOT ($2='paddle' AND COALESCE(p.paddle_transaction_id,'')=$4)
        AND NOT ($2='paypal' AND COALESCE(p.stripe_payment_intent_id,'')=$4))
    OR EXISTS(SELECT 1 FROM webhook_events w JOIN users u ON
      (u.paddle_subscription_id=w.payload->'data'->>'subscription_id' OR u.id::text=COALESCE(w.payload->'data'->'custom_data'->>'userId',w.payload->'data'->'custom_data'->>'user_id'))
      WHERE u.id=$1 AND w.provider='paddle' AND w.event_type IN ('transaction.paid','transaction.completed')
      AND w.payload->'data'->>'subscription_id' IS NOT NULL
      AND w.payload->'data'->>'origin' IN ('web','api','subscription_recurring')
      AND w.payload->'data'->'billing_period' IS NOT NULL AND w.payload->'data'->'billing_period'<>'null'::jsonb
      AND (CASE WHEN w.payload->'data'->'details'->'totals'->>'grand_total' ~ '^[0-9]+$'
        THEN (w.payload->'data'->'details'->'totals'->>'grand_total')::numeric ELSE 0 END)>0
      AND COALESCE(w.processed_at,w.created_at,'-infinity'::timestamp)<$5::timestamptz
      AND NOT ($2='paddle' AND w.payload->'data'->>'id'=$4))
    OR EXISTS(SELECT 1 FROM webhook_events w JOIN users u ON u.paypal_subscription_id=w.payload->'resource'->>'billing_agreement_id'
      WHERE u.id=$1 AND w.provider='paypal' AND w.event_type='PAYMENT.SALE.COMPLETED'
      AND w.payload->'resource'->>'id' IS NOT NULL
      AND (CASE WHEN w.payload->'resource'->'amount'->>'total' ~ '^[0-9]+(\\.[0-9]+)?$'
           THEN (w.payload->'resource'->'amount'->>'total')::numeric ELSE 0 END)>0
      -- PayPal's legacy configured one-time setup fee is $97, not a subscription payment.
      AND NOT (w.payload->'resource'->'amount'->>'currency'='USD'
         AND (CASE WHEN w.payload->'resource'->'amount'->>'total' ~ '^[0-9]+(\\.[0-9]+)?$'
             THEN (w.payload->'resource'->'amount'->>'total')::numeric ELSE 0 END)=97)
      AND COALESCE(w.processed_at,w.created_at,'-infinity'::timestamp)<$5::timestamptz
      AND NOT ($2='paypal' AND w.payload->'resource'->>'id'=$4))
  ) AS paid`,[userId,provider,paymentId,transactionId,paidAt])).rows[0]?.paid;
}

async function lockCustomer(client:PoolClient,userId:string) {
  return !!(await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[userId])).rows[0];
}

async function claim(client:PoolClient,userId:string,provider:Provider,candidate:Candidate|undefined) {
  if (!candidate) return false;
  if((await client.query('SELECT 1 FROM taboola_conversion_events WHERE customer_id=$1 AND event_name=$2',[userId,TABOOLA_EVENT])).rows.length)return false;
  // An unattributed first payment is still recorded so later renewals cannot
  // become an acquisition. Unsupported or incomplete monetary data is held for review.
  if (await priorPayment(client,userId,provider,candidate.payment_id,candidate.transaction_id,candidate.paid_at)) return false;
  const value = normalizePayment(candidate.transaction_id,candidate.revenue,candidate.currency);
  const click = validTaboolaClick(candidate.click_id);
  const status = !value?'skipped':click?'pending':'skipped';
  const reason = !value?'Missing/unsupported verified transaction details; no request sent':!click?'No attributable Taboola click ID; no request sent':null;
  const result = await client.query(`INSERT INTO taboola_conversion_events
      (customer_id,event_name,payment_id,click_id,status,payment_provider,transaction_id,revenue,currency,account_id,last_response,verified_payment_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING`,
    [userId,TABOOLA_EVENT,candidate.payment_id,click,status,provider,value?.orderid??null,value?.revenue??null,value?.currency??null,TABOOLA_ACCOUNT_ID,reason,candidate.paid_at]);
  return !!result.rowCount;
}

// Called only inside the verified base-subscription approval transaction.
export async function recordBankFirstPayment(client: PoolClient, userId: string, paymentId: string) {
  if(!await lockCustomer(client,userId)) return false;
  const candidate=(await client.query(`SELECT b.id::text AS payment_id,btrim(b.bank_transaction_reference) AS transaction_id,
    (b.amount_cents::numeric/100)::numeric(18,2)::text AS revenue,b.currency,b.taboola_click_id AS click_id,b.reviewed_at AS paid_at
    FROM cortexa_ec_bank_transfers b JOIN subscriptions s ON s.id=b.subscription_id
    JOIN teams t ON t.id=s.team_id AND t.owner_id=b.user_id
    WHERE b.user_id=$1 AND b.id::text=$2 AND b.status='verified' AND b.reviewed_at IS NOT NULL
      AND s.provider='ecuador_bank' AND NULLIF(btrim(b.bank_transaction_reference),'') IS NOT NULL
      AND b.offer_type='regular' AND b.amount_cents>0 AND b.billing_period IN ('monthly','annual')
      AND NOT EXISTS(SELECT 1 FROM crm_bank_refunds r WHERE r.transfer_id=b.id)`,[userId,paymentId])).rows[0];
  return claim(client,userId,'ecuador_bank',candidate);
}

// Must run in the same transaction as verified production activation, after payment insertion.
export async function recordDatafastFirstPayment(client: PoolClient, userId: string, orderId: string) {
  if(!await lockCustomer(client,userId)) return false;
  const candidate=(await client.query(`SELECT o.id::text AS payment_id,o.provider_payment_id AS transaction_id,
    p.amount::text AS revenue,p.currency,o.taboola_click_id AS click_id,COALESCE(p.payment_date,o.verified_at) AS paid_at
    FROM datafast_checkout_orders o JOIN payments p ON p.datafast_order_id=o.id AND p.subscription_id=o.subscription_id
    JOIN subscriptions s ON s.id=o.subscription_id JOIN teams t ON t.id=s.team_id
    WHERE o.id=$2 AND o.user_id=$1 AND t.owner_id=$1 AND o.environment='production' AND o.e2e_run_id IS NULL
      AND o.status='activated' AND o.verified_at IS NOT NULL AND o.provider_payment_id IS NOT NULL
      AND o.result_code='000.000.000' AND o.amount_cents>0 AND o.billing_period IN ('monthly','annual')
      AND s.provider='datafast' AND s.status='active' AND p.status='succeeded'
      AND p.currency=o.currency AND p.amount=o.amount_cents::numeric/100`,[userId,orderId])).rows[0];
  return claim(client,userId,'datafast',candidate);
}

// Called only after the provider verified the accepted base payment and the
// subscription transition succeeded. The activation fee for trial plans is
// NOT subscription revenue; their first regular charge can qualify once.
export async function recordNuveiFirstPayment(client:PoolClient,userId:string,subscriptionId:string,transactionId:string,kind:'activation'|'recurring',environment:string,verifiedAmount:unknown) {
  if(environment!=='production' || !transactionId) return false;
  if(!await lockCustomer(client,userId))return false;
  await client.query(`UPDATE nuvei_transactions n SET taboola_confirmed_at=COALESCE(n.taboola_confirmed_at,clock_timestamp())
    FROM nuvei_subscriptions s WHERE s.id=n.subscription_id AND s.user_id=n.user_id
      AND n.user_id=$1 AND s.id=$2 AND n.provider_transaction_id=$3 AND n.kind=$4 AND n.status='success' AND n.status_detail=3
      AND n.amount>0 AND s.status IN ('verification_pending','trialing','active')
      AND ((n.kind='activation' AND s.plan_key IN ('solo-paid','ecommerce'))
        OR (n.kind='recurring' AND s.plan_key IN ('solo','business','scale','solo-paid','ecommerce')))`,
    [userId,subscriptionId,transactionId,kind]);
  if(!Number.isFinite(Number(verifiedAmount)) || Number(verifiedAmount)<=0)return false;
  const candidate=(await client.query(`SELECT n.id::text AS payment_id,n.provider_transaction_id AS transaction_id,
    n.amount::text AS revenue,n.currency,COALESCE(s.taboola_click_id,u.taboola_click_id) AS click_id,n.taboola_confirmed_at AS paid_at
    FROM nuvei_transactions n JOIN nuvei_subscriptions s ON s.id=n.subscription_id AND s.user_id=n.user_id
    JOIN users u ON u.id=n.user_id
    WHERE n.user_id=$1 AND s.id=$2 AND n.provider_transaction_id=$3 AND n.kind=$4
      AND n.status='success' AND n.status_detail=3 AND n.taboola_confirmed_at IS NOT NULL AND n.amount=$5::numeric AND n.amount>0 AND n.currency=s.currency
      AND s.status IN ('verification_pending','trialing','active')
      AND ((n.kind='activation' AND s.plan_key IN ('solo-paid','ecommerce'))
        OR (n.kind='recurring' AND s.plan_key IN ('solo','business','scale')))`,
    [userId,subscriptionId,transactionId,kind,String(verifiedAmount)])).rows[0];
  return claim(client,userId,'nuvei',candidate);
}

// The calling controller verified the raw Paddle signature. The payment must
// belong to the linked base subscription; other checkout/add-on routes return earlier.
export async function recordPaddleFirstPayment(client:PoolClient,data:any,environment:string) {
  if(environment!=='production')return false;
  const payment=paddleSubscriptionPayment(data);
  if(!payment)return false;
  const rows=(await client.query('SELECT id,taboola_click_id FROM users WHERE paddle_subscription_id=$1 FOR UPDATE',[data.subscription_id])).rows;
  if(rows.length!==1)return false;
  const user=rows[0];
  const supplied=data?.custom_data?.userId||data?.custom_data?.user_id;
  if(supplied && supplied!==user.id)return false;
  return claim(client,user.id,'paddle',{payment_id:payment.orderid,transaction_id:payment.orderid,revenue:payment.revenue,currency:payment.currency,click_id:user.taboola_click_id,paid_at:Number.isFinite(Date.parse(data.updated_at||''))?data.updated_at:new Date()});
}

// Only called by the verified PayPal subscription SALE.COMPLETED webhook,
// after server-to-server lookup of the linked subscription at PayPal.
export async function recordPayPalFirstPayment(client:PoolClient,resource:any,subscription:any,environment:string) {
  if(environment!=='live')return false;
  const payment=paypalFirstRegularPayment(resource,subscription);
  if(!payment)return false;
  const rows=(await client.query('SELECT id,taboola_click_id FROM users WHERE paypal_subscription_id=$1 FOR UPDATE',[resource.billing_agreement_id])).rows;
  if(rows.length!==1)return false;
  const user=rows[0];
  return claim(client,user.id,'paypal',{payment_id:payment.orderid,transaction_id:payment.orderid,revenue:payment.revenue,currency:payment.currency,click_id:user.taboola_click_id,paid_at:resource.create_time});
}

@Injectable()
export class TaboolaService {
  private readonly logger = new Logger(TaboolaService.name);
  constructor(private readonly db: DatabaseService) {}

  @Interval(30000)
  async deliver(): Promise<void> {
    if (process.env.TABOOLA_S2S_ENABLED !== 'true' || process.env.DATAFAST_E2E_ENABLED === 'true') return;
    const testCustomer=allowedTestCustomer(process.env.TABOOLA_TEST_CUSTOMER_ID);
    if(testCustomer===undefined){this.logger.warn('Invalid TABOOLA_TEST_CUSTOMER_ID; delivery disabled');return;}
    try {
      // A crashed worker may already have sent the request; never auto-retry it.
      await this.db.query(`UPDATE taboola_conversion_events SET status='unknown',last_response='Worker interrupted; reconcile before retry'
        WHERE status='sending' AND attempted_at < now()-interval '5 minutes' AND ($1::uuid IS NULL OR customer_id=$1)`,[testCustomer]);
      const event = await this.db.transaction(async client => {
        const result = await client.query(`UPDATE taboola_conversion_events e SET status='sending',attempt_count=attempt_count+1,attempted_at=now()
          WHERE (customer_id,event_name)=(SELECT customer_id,event_name FROM taboola_conversion_events
            WHERE status='pending' AND attempt_count<5 AND account_id=2159285 AND ($1::uuid IS NULL OR customer_id=$1)
            ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED) RETURNING *`,[testCustomer]);
        return result.rows[0];
      });
      if (!event) return;
      let status = 'unknown';
      let response = 'Transport outcome uncertain; reconcile before retry';
      const url=postbackUrl(event);
      if (!url) { status='skipped'; response='Invalid click or verified transaction details; no request sent'; }
      else {
        try {
          const result = await fetch(url, {method:'GET',redirect:'error',signal:AbortSignal.timeout(10000)});
          response = `HTTP ${result.status}`;
          status = responseStatus(result.status);
          await result.body?.cancel().catch(()=>{});
        } catch { /* ambiguous network failures remain unknown */ }
      }
      await this.db.query(`UPDATE taboola_conversion_events SET status=$3,last_response=$4,sent_at=CASE WHEN $3='sent' THEN now() ELSE NULL END
        WHERE customer_id=$1 AND event_name=$2 AND status='sending'`,[event.customer_id,event.event_name,status,response]);
    } catch { this.logger.warn('Taboola delivery worker failed; inspect conversion ledger'); }
  }
}
