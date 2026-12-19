import { Injectable, NotFoundException, ConflictException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
@Injectable()
export class DatafastRenewalConsentService {
  constructor(private db: DatabaseService) {}
  private readonly quote = `SELECT s.id, s.current_period_end, o.id AS order_id, o.amount_cents, o.billing_period, t.id AS method_id, COALESCE(a.enabled,false) AS enabled FROM subscriptions s JOIN teams tm ON tm.id=s.team_id AND tm.subscription_id=s.id JOIN datafast_checkout_orders o ON o.subscription_id=s.id AND o.status='activated' AND o.environment='production' AND o.user_id=tm.owner_id AND o.quoted_plan_id=s.plan_id AND o.quoted_seat_limit=s.seat_limit JOIN datafast_registrations t ON t.source_order_id=o.id AND t.user_id=tm.owner_id AND t.environment='production' AND t.disabled_at IS NULL AND t.revoked_at IS NULL LEFT JOIN datafast_recurring_agreements a ON a.subscription_id=s.id WHERE tm.owner_id=$1 AND tm.id=$2 AND s.provider='datafast' AND s.status='active' AND NOT s.cancel_at_period_end ORDER BY t.created_at DESC LIMIT 1`;
  async get(user: string, team: string) {
    const row=(await this.db.query(this.quote,[user,team])).rows[0];
    return {quote:row||null, available:process.env.DATAFAST_RECURRING_REQUEST_SCHEMA_APPROVED==='true' && process.env.DATAFAST_RECURRING_APPROVED==='true' && process.env.DATAFAST_RECURRING_ENABLED==='true' && process.env.DATAFAST_ENV==='production'};
  }
  async set(user:string,team:string,body:any) {
    if(typeof body?.enabled!=='boolean') throw new ConflictException('Explicit consent required');
    return this.db.transaction(async c=>{
      const s=(await c.query(`SELECT s.id FROM subscriptions s JOIN teams t ON t.subscription_id=s.id AND t.id=s.team_id WHERE t.id=$1 AND t.owner_id=$2 AND s.provider='datafast' FOR UPDATE OF s`,[team,user])).rows[0];
      if(!s) throw new NotFoundException('Subscription unavailable');
      if(!body.enabled){await c.query('UPDATE datafast_recurring_agreements SET enabled=false WHERE subscription_id=$1',[s.id]);await c.query("INSERT INTO datafast_recurring_consent_events(subscription_id,user_id,action) VALUES($1,$2,'disabled')",[s.id,user]);return {enabled:false};}
      if(process.env.DATAFAST_RECURRING_REQUEST_SCHEMA_APPROVED!=='true'||process.env.DATAFAST_RECURRING_APPROVED!=='true'||process.env.DATAFAST_RECURRING_ENABLED!=='true'||process.env.DATAFAST_ENV!=='production') throw new ConflictException('Recurring unavailable');
      const q=(await c.query(this.quote,[user,team])).rows[0];
      if(!q||body.version!=='v1'||body.orderId!==q.order_id||body.methodId!==q.method_id||body.amountCents!==Number(q.amount_cents)||body.billingPeriod!==q.billing_period) throw new ConflictException('Quote changed; review again');
      await c.query(`INSERT INTO datafast_recurring_agreements(subscription_id,registration_id,source_order_id,consent_at,enabled) VALUES($1,$2,$3,now(),true) ON CONFLICT(subscription_id) DO UPDATE SET registration_id=EXCLUDED.registration_id,source_order_id=EXCLUDED.source_order_id,consent_at=now(),enabled=true`,[s.id,q.method_id,q.order_id]);
      await c.query(`INSERT INTO datafast_recurring_consent_events(subscription_id,user_id,action,quote) VALUES($1,$2,'enabled',$3::jsonb)`,[s.id,user,JSON.stringify({version:'v1',orderId:q.order_id,methodId:q.method_id,amountCents:Number(q.amount_cents),billingPeriod:q.billing_period,currency:'USD'})]);return {enabled:true};
    });
  }
}
