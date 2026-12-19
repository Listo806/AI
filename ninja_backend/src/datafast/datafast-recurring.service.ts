import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DatabaseService } from '../database/database.service';
import { DatafastConfigService } from './datafast-config.service';

@Injectable()
export class DatafastRecurringService {
  private readonly logger = new Logger(DatafastRecurringService.name);
  private running = false;
  constructor(private db: DatabaseService, private config: DatafastConfigService) {}
  private settings() {
    // Data 2 requires the mandatory payer fields but its sample omits them. Do not
    // send live recurring requests until Datafast explicitly approves this existing request schema.
    if (process.env.DATAFAST_RECURRING_REQUEST_SCHEMA_APPROVED !== 'true' || process.env.DATAFAST_RECURRING_ENABLED !== 'true' || process.env.DATAFAST_RECURRING_APPROVED !== 'true' || process.env.DATAFAST_ACTIVATION_ENABLED !== 'true') return null;
    const checkout = this.config.requireCheckout();
    if (checkout.env !== 'production') return null;
    const read = (key: string) => { const v = process.env['DATAFAST_RECURRING_' + key]?.trim(); if (!v) throw new Error('Recurring configuration incomplete'); return v; };
    const base = read('BASE_URL');
    if (base !== 'https://eu-prod.oppwa.com') throw new Error('Unapproved recurring gateway');
    const entity = read('ENTITY_ID');
    if (entity === checkout.entityId) throw new Error('Separate recurring entity required');
    return {base, entity, token:read('ACCESS_TOKEN'), mid:read('MID'), tid:read('TID'), eci:read('ECI'), pserv:read('PSERV'), channel:read('CHANNEL')};
  }
  @Cron('*/5 * * * *')
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      const cfg = this.settings(); if (!cfg) return;
      await this.db.query("UPDATE datafast_renewals SET status='review_required',updated_at=now() WHERE status='sending' AND updated_at<now()-interval '15 minutes'");
      const due = await this.db.query(`SELECT s.id FROM subscriptions s JOIN datafast_recurring_agreements a ON a.subscription_id=s.id WHERE a.enabled AND s.provider='datafast' AND s.status='active' AND NOT s.cancel_at_period_end AND s.current_period_end<=now() AND s.current_period_end>now()-interval '24 hours' AND NOT EXISTS(SELECT 1 FROM datafast_renewals r WHERE r.subscription_id=s.id AND r.period_end=s.current_period_end) ORDER BY s.current_period_end LIMIT 20`);
      for (const row of due.rows) { try { await this.renew(row.id,cfg); } catch { this.logger.warn('Recurring processing requires review'); } }
    } catch { this.logger.warn('Recurring scheduler unavailable'); } finally { this.running=false; }
  }
  private async renew(id: string, cfg: NonNullable<ReturnType<DatafastRecurringService['settings']>>) {
    const order = await this.db.transaction(async c => {
      const r = (await c.query(`SELECT s.id,s.current_period_end,o.billing_period,o.amount_cents,o.zero_rated_cents,o.taxable_cents,o.vat_cents,t.registration_id,t.id AS token_id FROM subscriptions s JOIN teams tm ON tm.id=s.team_id AND tm.subscription_id=s.id JOIN datafast_recurring_agreements a ON a.subscription_id=s.id JOIN datafast_registrations t ON t.id=a.registration_id JOIN datafast_checkout_orders o ON o.id=a.source_order_id WHERE s.id=$1 AND s.provider='datafast' AND s.status='active' AND NOT s.cancel_at_period_end AND s.current_period_end<=now() AND s.current_period_end>now()-interval '24 hours' AND a.enabled AND EXISTS(SELECT 1 FROM datafast_recurring_consent_events e WHERE e.subscription_id=s.id AND e.action='enabled' AND e.created_at>=a.consent_at AND e.quote->>'orderId'=o.id::text AND e.quote->>'methodId'=t.id::text AND e.quote->>'amountCents'=o.amount_cents::text AND e.quote->>'billingPeriod'=o.billing_period) AND t.disabled_at IS NULL AND t.revoked_at IS NULL AND t.environment='production' AND t.user_id=tm.owner_id AND o.user_id=tm.owner_id AND o.environment='production' AND o.status='activated' AND o.subscription_id=s.id AND o.quoted_plan_id=s.plan_id AND o.quoted_seat_limit=s.seat_limit FOR UPDATE OF s,a,t`,[id])).rows[0];
      if (!r || ![r.amount_cents,r.zero_rated_cents,r.taxable_cents,r.vat_cents].every(v=>Number.isSafeInteger(Number(v))&&Number(v)>=0) || Number(r.amount_cents)!==Number(r.zero_rated_cents)+Number(r.taxable_cents)+Number(r.vat_cents) || !/^[A-Za-z0-9_-]{1,200}$/.test(r.registration_id)) return null;
      const claim=(await c.query(`INSERT INTO datafast_renewals(subscription_id,registration_id,period_end,billing_period,amount_cents,status) VALUES($1,$2,$3,$4,$5,'sending') ON CONFLICT(subscription_id,period_end) DO NOTHING RETURNING id`,[id,r.token_id,r.current_period_end,r.billing_period,r.amount_cents])).rows[0];
      return claim ? {...r, renewalId:claim.id} : null;
    });
    if (!order) return;
    const money=(v:number)=>(Number(v)/100).toFixed(2);
    const body=new URLSearchParams({entityId:cfg.entity,amount:money(order.amount_cents),currency:'USD',paymentType:'DB',recurringType:'REPEATED','risk.parameters[USER_DATA1]':'REPEATED','risk.parameters[USER_DATA2]':cfg.channel,merchantTransactionId:order.renewalId,'customParameters[SHOPPER_MID]':cfg.mid,'customParameters[SHOPPER_TID]':cfg.tid,'customParameters[SHOPPER_ECI]':cfg.eci,'customParameters[SHOPPER_PSERV]':cfg.pserv,'customParameters[SHOPPER_VERSIONDF]':'2','customParameters[SHOPPER_VAL_BASE0]':money(order.zero_rated_cents),'customParameters[SHOPPER_VAL_BASEIMP]':money(order.taxable_cents),'customParameters[SHOPPER_VAL_IVA]':money(order.vat_cents)});
    let code: string|null=null; let payment: string|null=null;
    try {
      const response=await fetch(new URL(`/v1/registrations/${encodeURIComponent(order.registration_id)}/payments`,cfg.base),{method:'POST',body,headers:{Authorization:`Bearer ${cfg.token}`,'Content-Type':'application/x-www-form-urlencoded'},redirect:'error',signal:AbortSignal.timeout(20000)});
      const result=await response.json();
      code=typeof result?.result?.code==='string' && /^\d{3}\.\d{3}\.\d{3}$/.test(result.result.code)?result.result.code:null;
      payment=typeof result?.id==='string' && /^[A-Za-z0-9_-]{1,200}$/.test(result.id)?result.id:null;
      if (!response.ok || code!=='000.000.000' || !payment || result.merchantTransactionId!==order.renewalId || result.currency!=='USD' || result.paymentType!=='DB' || String(result.amount)!==money(order.amount_cents)) throw new Error('Unconfirmed renewal');
      await this.finalizeVerifiedRenewal(order.renewalId, payment, code);

    } catch {
      await this.db.query(`UPDATE datafast_renewals SET status='review_required',result_code=$2,provider_payment_id=$3,updated_at=now() WHERE id=$1 AND status='sending'`,[order.renewalId,code,payment]);
    }
  }
  // Shared by the scheduler and read-only gateway reconciliation. Never sends a debit.
  async finalizeVerifiedRenewal(id: string, payment: string, code: string) {
    if (code !== '000.000.000' || !/^[A-Za-z0-9_-]{1,200}$/.test(payment)) throw new Error('Invalid verified payment');
    if (process.env.DATAFAST_ACTIVATION_ENABLED !== 'true' || this.config.requireCheckout().env !== 'production') throw new Error('Activation disabled');
    return this.db.transaction(async c => {
      const r = (await c.query(`SELECT r.*,g.environment FROM datafast_renewals r JOIN datafast_registrations g ON g.id=r.registration_id WHERE r.id=$1 FOR UPDATE OF r`,[id])).rows[0];
      if (!r || r.environment !== 'production' || (r.provider_payment_id && r.provider_payment_id !== payment)) throw new Error('Renewal mismatch');
      if (r.status === 'paid') return;
      if (!['sending','review_required'].includes(r.status)) throw new Error('Renewal not recoverable');
      await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:production:${payment}`]);
      const duplicate = await c.query(`SELECT id FROM datafast_checkout_orders WHERE environment='production' AND provider_payment_id=$1 UNION ALL SELECT id FROM datafast_renewals WHERE provider_payment_id=$1 AND id<>$2`,[payment,id]);
      if (duplicate.rows.length) throw new Error('Duplicate gateway payment');
      const updated=await c.query(`UPDATE subscriptions SET current_period_start=current_period_end,current_period_end=current_period_end+CASE WHEN $3='annual' THEN interval '1 year' ELSE interval '1 month' END,updated_at=now() WHERE id=$1 AND current_period_end=$2 AND provider='datafast' AND status='active' AND NOT cancel_at_period_end RETURNING id`,[r.subscription_id,r.period_end,r.billing_period]);
      if (!updated.rows.length) throw new Error('Subscription changed');
      await c.query(`INSERT INTO payments(subscription_id,datafast_renewal_id,amount,currency,status,payment_date) VALUES($1,$2,$3::numeric/100,'USD','succeeded',now())`,[r.subscription_id,id,r.amount_cents]);
      await c.query(`UPDATE datafast_renewals SET status='paid',provider_payment_id=$2,result_code=$3,updated_at=now() WHERE id=$1`,[id,payment,code]);
    });
  }

}
