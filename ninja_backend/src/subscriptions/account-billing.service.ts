import { Injectable, ForbiddenException, BadRequestException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { NuveiService } from '../nuvei/nuvei.service';
import { PaddleService } from '../payments/paddle.service';

// This service is intentionally separate from platform/admin billing. Its only
// input is the authenticated user ID, never a team/customer/subscription ID
// supplied by the browser. Platform roles do not bypass account permission.
@Injectable()
export class AccountBillingService {
  constructor(private readonly db: DatabaseService, private readonly paddle: PaddleService, private readonly nuvei: NuveiService) {}

  private async scope(userId: string) {
    const { rows } = await this.db.query(
      `SELECT t.id AS "teamId", (t.owner_id=u.id) AS "isOwner",
              (t.owner_id=u.id OR EXISTS (
                SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=u.id
                  AND lower(m.status::text)='active' AND lower(m.role::text)='admin'
                  AND m.workspace_billing_allowed=true
              )) AS "canManage"
         FROM users u JOIN teams t ON (
           t.id=u.team_id OR (u.team_id IS NULL AND t.owner_id=u.id
             AND (SELECT count(*) FROM teams own WHERE own.owner_id=u.id)=1)
         )
        WHERE u.id=$1 AND u.is_active=true
          AND (t.owner_id=u.id OR EXISTS (
            SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=u.id AND lower(m.status::text)='active'
          )) LIMIT 1`, [userId],
    );
    return rows[0] || null;
  }

  private async current(teamId: string) {
    const { rows } = await this.db.query(
      `SELECT s.id,s.status,s.provider,s.seat_limit,s.bank_recurring_cents,s.bank_billing_period,
              s.paddle_subscription_id,s.paddle_customer_id,s.current_period_end,s.cancel_at_period_end,
              p.name AS plan_name,p.price AS catalog_price,
              n.id AS nuvei_id,n.user_id AS nuvei_payer,n.status AS nuvei_status,n.monthly_amount,to_jsonb(n)->>'billing_cycle' AS nuvei_cycle,n.currency AS nuvei_currency,
              c.last4,c.brand,c.status AS card_status,
              (SELECT count(*)::int FROM team_addon_history h WHERE h.team_id=s.team_id AND h.addon_key='seat' AND h.disabled_at IS NULL) AS extra_seats,
              df.amount_cents AS datafast_amount,df.currency AS datafast_currency,df.billing_period AS datafast_cycle,
              (a.enabled=true AND df.id=a.source_order_id AND df.quoted_plan_id=s.plan_id AND df.quoted_seat_limit=s.seat_limit AND r.user_id=t.owner_id AND r.disabled_at IS NULL AND r.revoked_at IS NULL AND EXISTS (SELECT 1 FROM datafast_recurring_consent_events e WHERE e.subscription_id=s.id AND e.action='enabled' AND e.created_at>=a.consent_at AND e.quote->>'orderId'=df.id::text AND e.quote->>'methodId'=r.id::text AND e.quote->>'amountCents'=df.amount_cents::text AND e.quote->>'billingPeriod'=df.billing_period)) AS datafast_agreed,
              (a.registration_id IS NOT NULL AND r.disabled_at IS NULL AND r.revoked_at IS NULL AND r.id IS NOT NULL AND r.user_id=t.owner_id) AS datafast_on_file
         FROM teams t JOIN LATERAL (
           SELECT s0.* FROM subscriptions s0 WHERE s0.team_id=t.id
             AND (t.subscription_id IS NULL OR s0.id=t.subscription_id)
           ORDER BY CASE WHEN s0.status IN ('active','trialing','past_due') THEN 0 ELSE 1 END,s0.created_at DESC LIMIT 1
         ) s ON true
         LEFT JOIN subscription_plans p ON p.id=s.plan_id
         LEFT JOIN nuvei_subscriptions n ON n.id=s.nuvei_subscription_id AND n.team_id=s.team_id AND s.provider='nuvei'
           AND COALESCE(to_jsonb(n)->>'product_key','agentic')='agentic'
         LEFT JOIN nuvei_cards c ON c.id=n.card_id AND c.user_id=n.user_id
         LEFT JOIN datafast_recurring_agreements a ON a.subscription_id=s.id AND s.provider='datafast'
         LEFT JOIN datafast_registrations r ON r.id=a.registration_id AND r.environment='production'
         LEFT JOIN LATERAL (SELECT d.* FROM datafast_checkout_orders d WHERE d.subscription_id=s.id AND d.user_id=t.owner_id AND d.environment='production' AND d.status='activated' ORDER BY (d.id=a.source_order_id) DESC NULLS LAST,d.verified_at DESC NULLS LAST LIMIT 1) df ON s.provider='datafast'
        WHERE t.id=$1`, [teamId],
    );
    return rows[0] || null;
  }

  private async includedWorkspaces(teamId: string, subscriptionId: string) {
    const { rows } = await this.db.query(
      `SELECT (SELECT count(*)::int FROM workspace_entitlements w WHERE w.team_id=$1 AND w.status='active'
                AND ((w.source='plan_included' AND w.plan_subscription_id=$2) OR w.source='included_promo'))
            + (SELECT COALESCE(sum(greatest(total-used,0)),0)::int FROM workspace_credits WHERE team_id=$1) AS count`,
      [teamId, subscriptionId],
    );
    const named = await this.db.query(
      `SELECT workspace_id AS "workspaceId" FROM workspace_entitlements w WHERE w.team_id=$1 AND w.status='active'
         AND ((w.source='plan_included' AND w.plan_subscription_id=$2) OR w.source='included_promo') ORDER BY workspace_id`,
      [teamId, subscriptionId],
    );
    return { count: Number(rows[0]?.count ?? 0), ids: named.rows.map((x:any)=>x.workspaceId) };
  }

  private async history(teamId: string) {
    // Only verified payment records/invoice references linked to this CRM team's
    // subscription rows. Never return raw webhooks, card tokens or payment secrets.
    const { rows } = await this.db.query(
      `WITH records AS (
         SELECT 'payment:'||p.id AS id, COALESCE(p.paddle_transaction_id,p.stripe_payment_intent_id,p.nuvei_transaction_id,df.provider_payment_id,dr.provider_payment_id,p.id::text) AS reference,
                COALESCE(invoice.number,p.stripe_invoice_id) AS "invoiceNumber",p.amount,p.currency,p.status,p.payment_date AS date
           FROM payments p JOIN subscriptions s ON s.id=p.subscription_id
           LEFT JOIN datafast_checkout_orders df ON df.id=p.datafast_order_id AND df.subscription_id=s.id
           LEFT JOIN datafast_renewals dr ON dr.id=p.datafast_renewal_id AND dr.subscription_id=s.id
           LEFT JOIN LATERAL (
             SELECT NULLIF(w.payload#>>'{data,invoice_number}','') AS number FROM webhook_events w
              WHERE w.provider='paddle' AND w.event_type IN ('transaction.completed','transaction.paid')
                AND w.payload#>>'{data,id}'=p.paddle_transaction_id ORDER BY w.created_at DESC LIMIT 1
           ) invoice ON true
          WHERE s.team_id=$1 AND p.status IN ('succeeded','refunded')
         UNION ALL
         SELECT 'nuvei:'||x.id,COALESCE(x.provider_transaction_id,x.id::text),NULL,x.amount,x.currency,x.status,x.created_at
           FROM nuvei_transactions x JOIN nuvei_subscriptions n ON n.id=x.subscription_id
           JOIN subscriptions s ON s.nuvei_subscription_id=n.id AND s.team_id=n.team_id AND s.provider='nuvei'
          WHERE s.team_id=$1 AND COALESCE(to_jsonb(n)->>'product_key','agentic')='agentic'
            AND x.kind IN ('activation','recurring') AND x.status IN ('success','partially_refunded','refunded','refund_pending')
            AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.subscription_id=s.id AND p.nuvei_transaction_id=x.provider_transaction_id)
         UNION ALL
         SELECT 'bank:'||x.id,x.reference,NULL,x.amount_cents::numeric/100,x.currency,
                CASE WHEN COALESCE(r.refunded,0)>=x.amount_cents THEN 'refunded' WHEN COALESCE(r.refunded,0)>0 THEN 'partially_refunded' ELSE 'succeeded' END,
                x.reviewed_at
           FROM cortexa_ec_bank_transfers x JOIN subscriptions s ON s.id=x.subscription_id
           LEFT JOIN LATERAL (SELECT sum(amount_cents) AS refunded FROM crm_bank_refunds WHERE transfer_id=x.id) r ON true
          WHERE s.team_id=$1 AND x.status='verified' AND x.reviewed_at IS NOT NULL AND x.offer_type IN ('regular','trial','seat')
       ) SELECT * FROM records ORDER BY date DESC NULLS LAST,id DESC LIMIT 100`, [teamId],
    );
    return rows;
  }

  private paddlePrice(data: any) {
    const items = Array.isArray(data?.items) ? data.items : [];
    if (!items.length) return null;
    const unit = (item:any)=>item?.price?.unitPrice ?? item?.price?.unit_price;
    const cycle = (item:any)=>item?.price?.billingCycle ?? item?.price?.billing_cycle;
    const currency = unit(items[0])?.currencyCode ?? unit(items[0])?.currency_code;
    const interval = cycle(items[0])?.interval;
    if (!['month','year'].includes(interval) || !currency || !['USD','EUR','GBP','CAD','AUD'].includes(currency)) return null;
    let cents = 0;
    for (const item of items) {
      const u=unit(item), c=cycle(item);
      if ((u?.currencyCode ?? u?.currency_code)!==currency || c?.interval!==interval || Number(c?.frequency)!==1 ||
          !/^\d+$/.test(String(u?.amount ?? '')) || !Number.isInteger(Number(item?.quantity)) || Number(item.quantity)<1) return null;
      cents+=Number(u.amount)*Number(item.quantity);
    }
    if (!Number.isSafeInteger(cents)) return null;
    return { amount:cents/100, currency, cycle:interval==='year'?'annual':'monthly', basis:'subtotal' };
  }

  async summary(userId: string) {
    const scope=await this.scope(userId);
    if (!scope) return { teamId:null,canView:false,reason:'no_account' };
    if (!scope.canManage) return { teamId:scope.teamId,canView:false,reason:'permission' };
    const sub=await this.current(scope.teamId);
    // Histories can still exist after a subscription ends.
    const invoices=await this.history(scope.teamId);
    if (!sub) return { teamId:scope.teamId,canView:true,canManage:true,subscription:null,paymentMethod:null,invoices };
    const included=await this.includedWorkspaces(scope.teamId,sub.id);
    let price: {amount:number,currency:string,cycle:string,basis:string}|null=null;
    let method: any=null;
    const validNumber=(n:any)=>n!==null && n!==undefined && Number.isFinite(Number(n)) && Number(n)>=0;
    if (sub.provider==='nuvei') {
      if (validNumber(sub.monthly_amount)&&Number(sub.monthly_amount)>0) price={amount:Number(sub.monthly_amount)+Number(sub.extra_seats||0)*67,currency:sub.nuvei_currency||'USD',cycle:sub.nuvei_cycle||'monthly',basis:'contracted'};
      const onFile=!!sub.card_status && sub.card_status!=='rejected';
      method={provider:'nuvei',brand:sub.brand||null,last4:/^\d{4}$/.test(String(sub.last4||''))?sub.last4:null,onFile,
        updateMode:String(sub.nuvei_payer)===String(userId)&&['trialing','active','past_due','suspended'].includes(sub.nuvei_status)?'nuvei':null,
        retryOnUpdate:['past_due','suspended'].includes(sub.nuvei_status)};
      
    } else if (sub.provider==='ecuador_bank') {
      if (validNumber(sub.bank_recurring_cents)&&Number(sub.bank_recurring_cents)>0) price={amount:Number(sub.bank_recurring_cents)/100,currency:'USD',cycle:sub.bank_billing_period||'monthly',basis:'subtotal'};
      method={provider:'ecuador_bank',onFile:false,updateMode:null};
    } else if (sub.provider==='datafast') {
      if(validNumber(sub.datafast_amount)) price={amount:Number(sub.datafast_amount)/100,currency:sub.datafast_currency||'USD',cycle:sub.datafast_cycle||'monthly',basis:sub.datafast_agreed?'contracted':'recorded'};
      method={provider:'datafast',onFile:sub.datafast_on_file===true,updateMode:null};
    } else if (sub.provider==='paddle') {
      // The live subscription gives the subscribed items, not today's catalog.
      if(sub.paddle_subscription_id) {
        try {
          const raw=await this.paddle.getSubscription(sub.paddle_subscription_id);
          const live=raw?.data ?? raw;
          if(String(live?.id)===String(sub.paddle_subscription_id)&&String(live?.customerId??live?.customer_id)===String(sub.paddle_customer_id)) price=this.paddlePrice(live);
        } catch { /* Unknown price is displayed as unavailable, never a fabricated amount. */ }
      }
      // Latest confirmed payment is not necessarily the current saved card.
      const last=await this.db.query(
        `SELECT w.payload#>'{data,payments}' AS payments FROM webhook_events w
          WHERE w.provider='paddle' AND w.event_type IN ('transaction.paid','transaction.completed')
            AND w.payload#>>'{data,subscription_id}'=$1 ORDER BY w.created_at DESC LIMIT 1`,
        [sub.paddle_subscription_id],
      );
      const paymentList=last.rows[0]?.payments;
      const paid=Array.isArray(paymentList)?paymentList.find((p:any)=>p.status==='captured'&&p.method_details?.card):null;
      const card=paid?.method_details?.card;
      method={provider:'paddle',brand:card?.type||null,last4:/^\d{4}$/.test(String(card?.last4||''))?card.last4:null,onFile:false,lastUsed:!!card,
        updateMode:scope.isOwner&&sub.paddle_subscription_id&&sub.paddle_customer_id&&['active','trialing','past_due'].includes(sub.status)?'paddle':null};
    } else {
      method={provider:sub.provider,onFile:false,updateMode:null};
      if(validNumber(sub.catalog_price)) price={amount:Number(sub.catalog_price),currency:'USD',cycle:'',basis:'catalog'};
    }
    return { teamId:scope.teamId,canView:true,canManage:true,
      subscription:{name:sub.plan_name||'Cortexa Agentic CRM',status:sub.nuvei_status||sub.status,price,seatLimit:sub.seat_limit,includedWorkspaceCount:included.count,includedWorkspaceIds:included.ids,nextBillingDate:sub.current_period_end,cancelAtPeriodEnd:sub.cancel_at_period_end},
      paymentMethod:method,invoices };
  }

  async updateNuveiCard(userId:string, cardId:unknown, confirmRetry:unknown) {
    const scope=await this.scope(userId);
    if(!scope?.canManage) throw new ForbiddenException('Billing permission required.');
    const s=await this.current(scope.teamId);
    if(s?.provider!=='nuvei'||!s.nuvei_id||String(s.nuvei_payer)!==String(userId)) throw new ForbiddenException('Only the billed account holder may update this card.');
    if(typeof cardId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cardId)) throw new BadRequestException('Choose a valid saved card.');
    if(['past_due','suspended'].includes(s.nuvei_status)&&confirmRetry!==true) throw new BadRequestException('Confirm that an overdue payment may be retried.');
    return this.nuvei.updateCard(s.nuvei_id,userId,cardId,false);
  }

  async cardPortal(userId:string) {
    const scope=await this.scope(userId);
    if(!scope?.isOwner || !scope.canManage) throw new ForbiddenException('Only the account owner can update this card.');
    const s=await this.current(scope.teamId);
    if(s?.provider!=='paddle'||!s.paddle_subscription_id||!s.paddle_customer_id||!['active','trialing','past_due'].includes(s.status)) throw new BadRequestException('Card update unavailable for this subscription.');
    const raw=await this.paddle.getSubscription(s.paddle_subscription_id);
    const data=raw?.data??raw;
    if(String(data?.id)!==String(s.paddle_subscription_id)||String(data?.customerId??data?.customer_id)!==String(s.paddle_customer_id)) throw new ForbiddenException('Payment account could not be verified.');
    const value=data?.managementUrls?.updatePaymentMethod??data?.management_urls?.update_payment_method;
    let url:URL;
    try { url=new URL(value); } catch { throw new BadRequestException('Payment provider has not supplied a card update link.'); }
    if(url.protocol!=='https:'||!/(^|\.)paddle\.com$/i.test(url.hostname)||url.username||url.password)throw new BadRequestException('Payment provider has not supplied a valid card update link.');
    return {url:url.toString()};
  }
}
