import { Injectable, ConflictException, NotFoundException } from '@nestjs/common';
import { AnalyticsService } from '../analytics/analytics.service';
import { DatabaseService } from '../database/database.service';
import { approvedDatafastCode } from './datafast-result.util';
import { requireE2eRun, requireE2eAccount, requireFreshE2eAccount, findDatafastE2ePlan, UUID } from './datafast-e2e-guard';
import { writeDatafastSubscription } from './datafast-activation-write';

@Injectable()
export class DatafastE2eService {
  constructor(private db:DatabaseService,private analytics:AnalyticsService) {}

  /** Called only by the authenticated gateway verification path for marked orders.
   * Sandbox remains 'verified'; no production activation or external event. */
  async activate(userId:string,orderId:string) {
    return this.db.transaction(async c=>{
      const run=await requireE2eRun(c);
      // Same lock ordering as production activation and checkout creation.
      const u=(await c.query('SELECT id,team_id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[userId])).rows[0];
      if(!u) throw new NotFoundException('Test customer unavailable');
      const o=(await c.query('SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE',[orderId,userId])).rows[0];
      if(!o) throw new NotFoundException('Test order unavailable');
      if(o.e2e_run_id!==run||o.environment!=='sandbox'||o.status!=='verified'||
         !o.verified_at||!o.checkout_id||!o.provider_payment_id||o.currency!=='USD'||
         !approvedDatafastCode('sandbox',o.certification_phase,o.result_code)||
         !UUID.test(o.quoted_plan_id||'')||o.quoted_team_id!==u.team_id||
         !['solo','business','scale'].includes(o.plan_key)||!['monthly','annual'].includes(o.billing_period)||
         !Number.isSafeInteger(Number(o.amount_cents))||Number(o.amount_cents)<1||Number(o.amount_cents)>5000||
         !Number.isSafeInteger(Number(o.quoted_seat_limit))||Number(o.quoted_seat_limit)<1)
        throw new ConflictException('E2E blocked: verified sandbox order and frozen quote required');
      const account=await requireE2eAccount(c,run,userId,u.team_id);
      const existing=(await c.query('SELECT * FROM datafast_e2e_activations WHERE order_id=$1 AND run_id=$2 AND user_id=$3',[orderId,run,userId])).rows[0];
      if(existing) {
        if(o.subscription_id!==existing.subscription_id||existing.team_id!==u.team_id) throw new ConflictException('E2E evidence requires review');
        return {subscriptionId:existing.subscription_id,alreadyProcessed:true,passKind:account.pass_kind,emailVerificationMode:account.emailVerificationMode};
      }
      if(o.subscription_id) throw new ConflictException('E2E order already linked; reconciliation required');
      await requireFreshE2eAccount(c,userId,u.team_id);
      const plan=await findDatafastE2ePlan(c,o.quoted_plan_id,o.plan_key);
      if(!plan||Number(plan.seat_limit)!==Number(o.quoted_seat_limit)) throw new ConflictException('E2E test plan changed');
      const result=await writeDatafastSubscription(c,userId,o,u.team_id,o.quoted_plan_id);
      // Sandbox subscription/payment evidence lives in the test ledger. For a
      // newly registered operator-attested fixture, leave real paid-email lifecycle
      // timestamps untouched: setting them would incorrectly trigger the live
      // post-payment email-verification gate. Do not send an email or fake verification.
      await c.query("UPDATE users SET selected_plan=$2,billing_cycle=$3,account_status='active',payment_confirmed_at=CASE WHEN $4::boolean THEN COALESCE(payment_confirmed_at,now()) ELSE payment_confirmed_at END,account_activated_at=CASE WHEN $4::boolean THEN COALESCE(account_activated_at,now()) ELSE account_activated_at END WHERE id=$1",[userId,o.plan_key,o.billing_period,account.emailVerificationMode==='verified_email']);
      await c.query('UPDATE datafast_checkout_orders SET subscription_id=$2,updated_at=now() WHERE id=$1',[orderId,result.subscriptionId]);
      await c.query(`INSERT INTO datafast_e2e_activations(order_id,run_id,user_id,team_id,subscription_id,payment_id,amount_cents)
        VALUES($1,$2,$3,$4,$5,$6,$7)`,[orderId,run,userId,u.team_id,result.subscriptionId,result.paymentId,o.amount_cents]);
      await c.query(`INSERT INTO datafast_e2e_tracking_events(run_id,customer_id,event_name,order_id,value_cents,currency)
        VALUES($1,$2,'first_paid_subscription',$3,$4,'USD')`,[run,userId,orderId,o.amount_cents]);
      return {subscriptionId:result.subscriptionId,alreadyProcessed:false,passKind:account.pass_kind,emailVerificationMode:account.emailVerificationMode};
    });
  }

  /** Read actual rows. No client-supplied status, amount, customer or conversion. */
  async evidence(userId:string,orderId:string) {
    const run=await requireE2eRun(this.db);
    const o=(await this.db.query(`SELECT o.id,o.status,o.result_code,o.amount_cents,o.currency,o.verified_at,
        a.pass_kind,a.team_id,e.subscription_id,e.payment_id,
        (u.email_verified_at IS NOT NULL) AS email_verified,
        CASE WHEN u.email_verified_at IS NOT NULL THEN 'verified_email' WHEN a.test_identity_confirmed_at IS NOT NULL AND a.test_identity_email=lower(btrim(u.email)) THEN 'operator_confirmed_sandbox_identity' ELSE 'not_confirmed' END AS email_verification_mode,
        (SELECT count(*)::int FROM subscriptions s WHERE s.id=e.subscription_id AND s.team_id=a.team_id AND s.provider='datafast' AND s.status='active') AS paid_subscriptions,
        (SELECT count(*)::int FROM payments p WHERE p.datafast_order_id=o.id AND p.subscription_id=e.subscription_id AND p.status='succeeded' AND p.currency='USD' AND p.amount=o.amount_cents::numeric/100) AS paid_payments,
        (SELECT count(*)::int FROM datafast_e2e_tracking_events t WHERE t.run_id=a.run_id AND t.customer_id=a.user_id AND t.order_id=o.id AND t.event_name='first_paid_subscription') AS test_events,
        (SELECT count(*)::int FROM taboola_conversion_events t WHERE t.customer_id=o.user_id AND t.payment_id=o.id::text) AS live_events
      FROM datafast_checkout_orders o JOIN datafast_e2e_accounts a ON a.run_id=o.e2e_run_id AND a.user_id=o.user_id
      JOIN users u ON u.id=a.user_id AND u.team_id=a.team_id AND u.deleted_at IS NULL
      JOIN teams team ON team.id=a.team_id AND team.owner_id=a.user_id
      LEFT JOIN datafast_e2e_activations e ON e.order_id=o.id AND e.run_id=a.run_id
      WHERE o.id=$1 AND o.user_id=$2 AND o.e2e_run_id=$3 AND o.environment='sandbox'`,[orderId,userId,run])).rows[0];
    if(!o) throw new NotFoundException('Test order unavailable');
    const actual=await this.analytics.getBillingOverview(userId,o.team_id,30,'all');
    const firstPaid=actual.records.firstPaid.filter(r=>r.id===orderId&&r.user_id===userId).length;
    const activeSubscriptions=actual.records.subscriptions.filter(r=>r.id===o.subscription_id).length;
    return { ...o, analytics_first_paid:firstPaid, analytics_active_subscriptions:activeSubscriptions, runId:run, sandbox:true, trackingDestination:'isolated_test_sink', realizeStatus:'Blocked: approved external test connection and receipt required' };
  }
}
