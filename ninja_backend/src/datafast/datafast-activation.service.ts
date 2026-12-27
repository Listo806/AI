import { Injectable, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastConfigService } from './datafast-config.service';
import { writeDatafastSubscription } from './datafast-activation-write';
import { recordDatafastFirstPayment } from '../taboola/taboola.service';

// Internal only. A future production checkout must persist an authoritative quote
// and a trusted gateway verifier must mark the order verified before calling this.
@Injectable()
export class DatafastActivationService {
  constructor(private db: DatabaseService, private config: DatafastConfigService) {}
  async activate(userId: string, orderId: string) {
    if (process.env.DATAFAST_ACTIVATION_ENABLED !== 'true' || this.config.requireCheckout().env !== 'production') throw new ServiceUnavailableException('Production activation disabled');
    return this.db.transaction(async client => {
      const user = (await client.query('SELECT id,team_id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[userId])).rows[0];
      if (!user) throw new NotFoundException('Customer unavailable');
      const order = (await client.query('SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE',[orderId,userId])).rows[0];
      if (!order) throw new NotFoundException('Order unavailable');
      if (order.environment !== 'production' || order.e2e_run_id) throw new ConflictException('Sandbox cannot activate subscriptions');
      if (order.status === 'activated' && order.subscription_id) return {subscriptionId:order.subscription_id,alreadyProcessed:true};
      if (order.status !== 'verified' || !order.verified_at || !order.provider_payment_id || order.result_code !== '000.000.000' || order.currency !== 'USD' || !order.quoted_team_id || !order.quoted_plan_id || !order.quoted_seat_limit || Number(order.amount_cents)<=0 || !['monthly','annual'].includes(order.billing_period) || !['solo','business','scale'].includes(order.plan_key)) throw new ConflictException('Verified production subscription quote required');
      const team = (await client.query('SELECT id,owner_id FROM teams WHERE id=$1 FOR UPDATE',[order.quoted_team_id])).rows[0];
      if (!team || team.owner_id !== userId || user.team_id !== team.id) throw new ConflictException('Team ownership changed');
      const plan = (await client.query('SELECT id,seat_limit FROM subscription_plans WHERE id=$1 AND is_active=true',[order.quoted_plan_id])).rows[0];
      if (!plan || Number(plan.seat_limit)!==Number(order.quoted_seat_limit)) throw new ConflictException('Plan requires reconciliation');
      const active = await client.query("SELECT id FROM subscriptions WHERE team_id=$1 AND status IN ('active','trialing','past_due','unpaid','incomplete') FOR UPDATE",[team.id]);
      if (active.rows.length) throw new ConflictException('Existing subscription requires reconciliation');
      const sub = await writeDatafastSubscription(client,userId,order,team.id,plan.id);
      await client.query("UPDATE datafast_checkout_orders SET status='activated',subscription_id=$2,updated_at=now() WHERE id=$1",[order.id,sub.subscriptionId]);
      await recordDatafastFirstPayment(client, userId, order.id);
      return {subscriptionId:sub.subscriptionId,alreadyProcessed:false};
    });
  }
}
