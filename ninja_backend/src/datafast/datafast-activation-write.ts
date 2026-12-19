import type { PoolClient } from 'pg';

/** Shared subscription + payment + team/user write path. Caller must lock and validate
 * the customer, order, team, plan and environment before invoking. */
export async function writeDatafastSubscription(client:PoolClient,userId:string,order:any,teamId:string,planId:string) {
  const sub=(await client.query(`INSERT INTO subscriptions(team_id,plan_id,provider,status,seat_limit,current_period_start,current_period_end)
    VALUES($1,$2,'datafast','active',$3,now(),now()+CASE WHEN $4='annual' THEN interval '1 year' ELSE interval '1 month' END) RETURNING id`,
    [teamId,planId,order.quoted_seat_limit,order.billing_period])).rows[0];
  const payment=(await client.query("INSERT INTO payments(subscription_id,datafast_order_id,amount,currency,status,payment_date) VALUES($1,$2,$3::numeric/100,'USD','succeeded',now()) RETURNING id",
    [sub.id,order.id,order.amount_cents])).rows[0];
  await client.query('UPDATE teams SET subscription_id=$2,seat_limit=$3,token_version=token_version+1,updated_at=now() WHERE id=$1',[teamId,sub.id,order.quoted_seat_limit]);
  await client.query("UPDATE users SET is_active=true,payment_status='active',checkout_status='paid',plan=$2,updated_at=now() WHERE id=$1",[userId,order.plan_key]);
  return {subscriptionId:sub.id,paymentId:payment.id};
}
