import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { MarketplacePlansService } from './marketplace-plans.service';

const AMOUNTS: Record<string, number> = { solo: 12700, business: 29700, scale: 49700 };
const TRIAL_FEES: Record<string, number> = { solo: 1100, business: 2200, scale: 3300 };
const ECUADOR_IVA_PERCENT = 15;
const withIva = (cents:number) => Math.round(cents * (100 + ECUADOR_IVA_PERCENT) / 100);
@Injectable()
export class EcuadorBankCheckoutService {
  constructor(private readonly db: DatabaseService, private readonly marketplace: MarketplacePlansService) {}
  private async schema() {
    await this.db.query(`CREATE TABLE IF NOT EXISTS cortexa_ec_bank_transfers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
      plan_key text NOT NULL, amount_cents integer NOT NULL, currency text NOT NULL DEFAULT 'USD',
      reference text NOT NULL UNIQUE, bank_transaction_reference text, status text NOT NULL DEFAULT 'awaiting_transfer'
      CHECK(status IN ('awaiting_transfer','pending_review','verified','rejected')),
      reviewed_by uuid REFERENCES users(id), reviewed_at timestamptz, review_note text,
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
    )`);
    await this.db.query(`ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS offer_type text NOT NULL DEFAULT 'regular'`);
    await this.db.query(`ALTER TABLE cortexa_ec_bank_transfers ADD COLUMN IF NOT EXISTS billing_period text NOT NULL DEFAULT 'monthly'`);
    await this.db.query(`DROP INDEX IF EXISTS cortexa_ec_bank_pending_unique`);
    await this.db.query(`CREATE UNIQUE INDEX IF NOT EXISTS cortexa_ec_bank_pending_unique
      ON cortexa_ec_bank_transfers(user_id,plan_key,offer_type,billing_period) WHERE status IN ('awaiting_transfer','pending_review')`);
  }
  bankDetails() { return this.marketplace.bankDetails(); }
  async create(userId:string, planKey:string, billing='monthly', source='') {
    const requestedPlan = String(planKey||'').toLowerCase();
    const plan = ({team:'business',growth:'scale'} as Record<string,string>)[requestedPlan] || requestedPlan;
    if (!Object.prototype.hasOwnProperty.call(AMOUNTS,plan)) throw new BadRequestException('Invalid plan');
    const offer = source === 'trial' ? 'trial' : 'regular';
    await this.schema();
    if (offer === 'trial') {
      const used = await this.db.query(`SELECT 1 FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND offer_type='trial' AND status='verified' LIMIT 1`, [userId]);
      if (used.rows.length) throw new ConflictException('Trial already used; choose the regular monthly plan');
    }
    const period = billing === 'annual' || billing === 'yearly' ? 'annual' : 'monthly';
    if (period !== 'monthly' && !(source === 'direct-paid' && plan === 'solo')) throw new BadRequestException('Annual Ecuador bank billing is not configured');
    if (!this.bankDetails().configured) throw new ServiceUnavailableException('Bank details not configured');
    await this.schema();
    const existing = await this.db.query(`SELECT id,reference,status,amount_cents,plan_key,offer_type,billing_period FROM cortexa_ec_bank_transfers
      WHERE user_id=$1 AND plan_key=$2 AND offer_type=$3 AND billing_period=$4 AND status IN ('awaiting_transfer','pending_review') ORDER BY created_at DESC LIMIT 1`,[userId,plan,offer,period]);
    if (existing.rows.length) return this.format(existing.rows[0]);
    const row = await this.db.query(`INSERT INTO cortexa_ec_bank_transfers(user_id,plan_key,amount_cents,reference,offer_type,billing_period)
      VALUES($1,$2,$3,'CX-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12))),$4,$5)
      ON CONFLICT DO NOTHING RETURNING id,reference,status,amount_cents,plan_key,offer_type,billing_period`,[userId,plan,withIva(period==='annual'?80400:offer==='trial'?TRIAL_FEES[plan]:AMOUNTS[plan]),offer,period]);
    if(row.rows.length) return this.format(row.rows[0]);
    const retry=await this.db.query(`SELECT id,reference,status,amount_cents,plan_key,offer_type,billing_period FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND plan_key=$2 AND offer_type=$3 AND billing_period=$4 AND status IN ('awaiting_transfer','pending_review') LIMIT 1`,[userId,plan,offer,period]);
    return this.format(retry.rows[0]);
  }
  private format(r:any) {return {id:r.id,reference:r.reference,status:r.status,amount:Number(r.amount_cents)/100,currency:'USD',offerType:r.offer_type||'regular',billing:r.billing_period||'monthly',planKey:r.plan_key,ivaPercent:ECUADOR_IVA_PERCENT,trialDays:r.offer_type==='trial'?14:0,renewalAmount:withIva(r.billing_period==='annual'?80400:AMOUNTS[r.plan_key]||0)/100,trialFeeCredited:false,requiresManualVerification:true};}
  async confirm(userId:string,id:string,transactionReference:string) {
    const ref=String(transactionReference||'').trim();
    if(ref.length<4||ref.length>120) throw new BadRequestException('Bank transaction reference must be 4–120 characters');
    await this.schema();
    const r=await this.db.query(`UPDATE cortexa_ec_bank_transfers SET bank_transaction_reference=$3,status='pending_review',updated_at=now()
      WHERE id=$1 AND user_id=$2 AND status IN ('awaiting_transfer','rejected') RETURNING id,reference,status,amount_cents`,[id,userId,ref]);
    if(!r.rows.length) throw new BadRequestException('Transfer not found or already submitted');
    return this.format(r.rows[0]);
  }
  async mine(userId:string,id:string) {await this.schema();const r=await this.db.query(`SELECT id,reference,status,amount_cents,plan_key,offer_type,billing_period FROM cortexa_ec_bank_transfers WHERE id=$1 AND user_id=$2`,[id,userId]);if(!r.rows.length)throw new NotFoundException();return this.format(r.rows[0]);}
  async list() {await this.schema();return (await this.db.query(`SELECT t.id,t.user_id,u.email,t.plan_key,t.amount_cents,t.reference,t.bank_transaction_reference,t.status,t.created_at,t.reviewed_at
    FROM cortexa_ec_bank_transfers t JOIN users u ON u.id=t.user_id ORDER BY t.created_at DESC LIMIT 200`)).rows;}
  async review(id:string,adminId:string,approve:boolean,note:string) {
    await this.schema();
    // Review and access grant must commit together; concurrent admin approvals
    // serialize on the transfer row. Never create a Nuvei recurring mandate.
    return this.db.transaction(async (client) => {
      const result = await client.query(`SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 FOR UPDATE`, [id]);
      const transfer = result.rows[0];
      if (!transfer) throw new NotFoundException('Transfer not found');
      if (transfer.status === 'verified') return {id,reference:transfer.reference,status:'verified',alreadyProcessed:true,accessActivated:true};
      if (transfer.status !== 'pending_review') throw new BadRequestException('Request not pending review');
      if (!approve) {
        const rejected = await client.query(`UPDATE cortexa_ec_bank_transfers
          SET status='rejected',reviewed_by=$2,reviewed_at=NOW(),review_note=$3,updated_at=NOW()
          WHERE id=$1 RETURNING id,status,reference`,[id,adminId,String(note||'').slice(0,1000)]);
        return {...rejected.rows[0],accessActivated:false};
      }
      const isTrial = transfer.offer_type === 'trial';
      const expected = withIva(transfer.billing_period==='annual' && transfer.plan_key==='solo' && !isTrial ? 80400 : isTrial ? TRIAL_FEES[transfer.plan_key] : AMOUNTS[transfer.plan_key]);
      if (!expected || expected !== Number(transfer.amount_cents) || transfer.currency !== 'USD'
          || !transfer.bank_transaction_reference) throw new BadRequestException('Payment data failed validation');
      const u = await client.query(`SELECT id,team_id FROM users WHERE id=$1 FOR UPDATE`,[transfer.user_id]);
      if (!u.rows.length) throw new NotFoundException('Customer not found');
      const team = await client.query(`SELECT id,owner_id FROM teams
        WHERE id=COALESCE($1::uuid,(SELECT id FROM teams WHERE owner_id=$2 ORDER BY created_at LIMIT 1)) FOR UPDATE`,[u.rows[0].team_id,transfer.user_id]);
      if (!team.rows.length || team.rows[0].owner_id !== transfer.user_id)
        throw new ConflictException('Customer must own a CRM team before activation');
      const teamId=team.rows[0].id;
      // Do not silently replace an existing active provider-managed subscription.
      const existing = await client.query(`SELECT id,provider,status FROM subscriptions
        WHERE team_id=$1 AND status IN ('active','trialing','past_due') FOR UPDATE`,[teamId]);
      if (existing.rows.some((r:any)=>r.provider!=='ecuador_bank'))
        throw new ConflictException('Existing active billing subscription requires manual reconciliation');
      const seats:Record<string,number>={solo:1,business:3,scale:5};
      const seatLimit=seats[transfer.plan_key];
      // Bank transfers grant one paid month only; there is no automatic renewal.
      const period = await client.query(isTrial ? `SELECT NOW() AS started, NOW()+INTERVAL '14 days' AS ends` : transfer.billing_period==='annual' ? `SELECT NOW() AS started, NOW()+INTERVAL '1 year' AS ends` : `SELECT NOW() AS started, NOW()+INTERVAL '1 month' AS ends`);
      const start=period.rows[0].started,end=period.rows[0].ends;
      let subId:string;
      const bankSub=existing.rows.find((r:any)=>r.provider==='ecuador_bank');
      if (isTrial) {
        const prior = await client.query(`SELECT 1 FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND offer_type='trial' AND status='verified' LIMIT 1`,[transfer.user_id]);
        if (prior.rows.length) throw new ConflictException('Trial already activated');
      }
      if(bankSub){
        subId=bankSub.id;
        await client.query(`UPDATE subscriptions SET status=$5,seat_limit=$2,
          current_period_start=$3,current_period_end=$4,updated_at=NOW() WHERE id=$1`,[subId,seatLimit,start,end,'active']);
      } else {
        const inserted=await client.query(`INSERT INTO subscriptions
          (team_id,provider,status,seat_limit,current_period_start,current_period_end,created_at,updated_at)
          VALUES($1,'ecuador_bank',$5,$2,$3,$4,NOW(),NOW()) RETURNING id`,[teamId,seatLimit,start,end,'active']);
        subId=inserted.rows[0].id;
      }
      await client.query(`UPDATE teams SET subscription_id=$2,seat_limit=$3,token_version=token_version+1,updated_at=NOW() WHERE id=$1`,[teamId,subId,seatLimit]);
      await client.query(`UPDATE users SET is_active=true,payment_status='active',checkout_status='paid',
        plan=$2,updated_at=NOW() WHERE id=$1`,[transfer.user_id,transfer.plan_key]);
      const reviewed=await client.query(`UPDATE cortexa_ec_bank_transfers
        SET status='verified',reviewed_by=$2,reviewed_at=NOW(),review_note=$3,updated_at=NOW()
        WHERE id=$1 RETURNING id,status,reference`,[id,adminId,String(note||'').slice(0,1000)]);
      return {...reviewed.rows[0],accessActivated:true,subscriptionId:subId,paidThrough:end,trial:isTrial,autoRenew:false};
    });
  }
}
