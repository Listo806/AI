import { recordBankFirstPayment, validTaboolaClick } from '../taboola/taboola.service';
import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { MarketplacePlansService } from './marketplace-plans.service';

const AMOUNTS: Record<string, number> = { solo: 12700, business: 29700, scale: 49700 };
const TRIAL_FEES: Record<string, number> = { solo: 1100, business: 2200, scale: 3300 };
const ECUADOR_IVA_PERCENT = 15;
const withIva = (cents:number) => Math.round(cents * (100 + ECUADOR_IVA_PERCENT) / 100);
@Injectable()
export class EcuadorBankCheckoutService {
  private readonly logger = new Logger(EcuadorBankCheckoutService.name);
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
  async create(userId:string, planKey:string, billing='monthly', source='', taboolaClickId?:unknown) {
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
    const extra = offer==='regular' ? Number((await this.db.query(`SELECT count(*)::int AS n FROM team_addon_history h JOIN teams t ON t.id=h.team_id WHERE t.owner_id=$1 AND h.addon_key='seat' AND h.disabled_at IS NULL AND h.bank_transfer_id IS NOT NULL`,[userId])).rows[0].n) : 0;
    if(extra && period==='annual') throw new ConflictException('Annual billing with extra seats requires reconciliation');
    const quoted = withIva((period==='annual'?80400:offer==='trial'?TRIAL_FEES[plan]:AMOUNTS[plan])+extra*6700);
    const click = validTaboolaClick(taboolaClickId);
    const existing = await this.db.query(`SELECT id,reference,status,amount_cents,plan_key,offer_type,billing_period FROM cortexa_ec_bank_transfers
      WHERE user_id=$1 AND plan_key=$2 AND offer_type=$3 AND billing_period=$4 AND status IN ('awaiting_transfer','pending_review') ORDER BY created_at DESC LIMIT 1`,[userId,plan,offer,period]);
    if (existing.rows.length) { if(Number(existing.rows[0].amount_cents)!==quoted) throw new ConflictException('Pending quote requires admin reconciliation'); if (click) await this.db.query(`UPDATE cortexa_ec_bank_transfers SET taboola_click_id=$2 WHERE id=$1 AND user_id=$3 AND status='awaiting_transfer' AND taboola_click_id IS NULL`,[existing.rows[0].id,click,userId]); return this.format(existing.rows[0]); }
    const row = await this.db.query(`INSERT INTO cortexa_ec_bank_transfers(user_id,plan_key,amount_cents,reference,offer_type,billing_period,taboola_click_id)
      VALUES($1,$2,$3,'CX-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),$4,$5,COALESCE($6,(SELECT taboola_click_id FROM users WHERE id=$1)))
      ON CONFLICT DO NOTHING RETURNING id,reference,status,amount_cents,plan_key,offer_type,billing_period`,[userId,plan,quoted,offer,period,click]);
    if(row.rows.length) return this.format(row.rows[0]);
    const retry=await this.db.query(`SELECT id,reference,status,amount_cents,plan_key,offer_type,billing_period FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND plan_key=$2 AND offer_type=$3 AND billing_period=$4 AND status IN ('awaiting_transfer','pending_review') LIMIT 1`,[userId,plan,offer,period]);
    return this.format(retry.rows[0]);
  }
  // Workspace payments reuse the existing transfer ledger and admin review.
  // Keep disabled until multi-workspace access and pricing are certified.
  async createWorkspaceTransfer(userId:string, orderId:string) {
    // V30 drafts are not payable until isolation and bank quote approval are certified.
    void userId; void orderId;
    throw new ServiceUnavailableException('Workspace checkout is not available');
  }
  // Existing paid workspaces only; initial purchase remains locked.
  async createRenewalTransfer(userId:string, cycleId:string) {
    if(process.env.WORKSPACE_RENEWAL_CHECKOUT_ENABLED!=='true') throw new ServiceUnavailableException('Workspace renewal checkout is not available');
    if(!this.bankDetails().configured) throw new ServiceUnavailableException('Bank details not configured');
    await this.schema();
    return this.db.transaction(async client=>{
      const cycle=(await client.query(`SELECT b.*,c.team_id,c.next_billing_at,c.status AS contract_status,c.provider AS contract_provider
        FROM workspace_recurring_cycles b JOIN workspace_recurring_contracts c ON c.id=b.contract_id
        JOIN workspace_entitlements e ON e.id=c.workspace_instance_id AND e.team_id=c.team_id
        JOIN teams t ON t.id=c.team_id WHERE b.id=$1 AND e.source='bank_addon' AND e.status='active'
        AND (t.owner_id=$2 OR EXISTS(SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true)) FOR UPDATE OF b,c`,[cycleId,userId])).rows[0];
      if(!cycle) throw new NotFoundException('Renewal cycle not found');
      if(cycle.status!=='pending'||cycle.provider!=='ecuador_bank'||cycle.contract_provider!=='ecuador_bank'||!['active','past_due'].includes(cycle.contract_status)||new Date(cycle.next_billing_at).getTime()!==new Date(cycle.period_start).getTime()||Number(cycle.subtotal_cents)!==6700||Number(cycle.tax_cents)!==1005||cycle.currency!=='USD') throw new ConflictException('Renewal cycle unavailable');
      if(cycle.bank_transfer_id){
        const existing=(await client.query('SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1',[cycle.bank_transfer_id])).rows[0];
        if(!existing||existing.user_id!==userId||existing.offer_type!=='workspace_renewal'||existing.plan_key!=='workspace-renewal:'+cycleId||Number(existing.amount_cents)!==7705||existing.currency!=='USD') throw new ConflictException('Renewal transfer requires reconciliation');
        return this.format(existing);
      }
      const transfer=(await client.query(`INSERT INTO cortexa_ec_bank_transfers(user_id,plan_key,amount_cents,reference,offer_type,billing_period)
        VALUES($1,$2,7705,'CX-'||upper(substr(replace(gen_random_uuid()::text,'-',''),1,12)),'workspace_renewal','monthly') RETURNING *`,[userId,'workspace-renewal:'+cycleId])).rows[0];
      await client.query('UPDATE workspace_recurring_cycles SET bank_transfer_id=$2 WHERE id=$1',[cycleId,transfer.id]);
      return this.format(transfer);
    });
  }
  private format(r:any) {return {id:r.id,reference:r.reference,status:r.status,amount:Number(r.amount_cents)/100,currency:'USD',offerType:r.offer_type||'regular',billing:r.billing_period||'monthly',planKey:r.plan_key,ivaPercent:ECUADOR_IVA_PERCENT,trialDays:r.offer_type==='trial'?14:0,renewalAmount:withIva(r.billing_period==='annual'?80400:(['workspace','workspace_renewal'].includes(r.offer_type)?6700:AMOUNTS[r.plan_key]||0))/100,trialFeeCredited:false,requiresManualVerification:true};}
  async confirm(userId:string,id:string,transactionReference:string,receipt?:Express.Multer.File) {
    const ref=String(transactionReference||'').trim();
    if(ref.length<4||ref.length>120) throw new BadRequestException('Bank transaction reference must be 4–120 characters');
    await this.schema();
    return this.db.transaction(async client => {
    const current=(await client.query('SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,userId])).rows[0];
    if(!current) throw new NotFoundException('Transfer not found');
    if(['workspace','workspace_renewal'].includes(current.offer_type)) {
      const access=current.offer_type==='workspace_renewal'?await client.query(`SELECT b.id FROM workspace_recurring_cycles b JOIN workspace_recurring_contracts c ON c.id=b.contract_id JOIN teams t ON t.id=c.team_id WHERE b.bank_transfer_id=$1 AND c.provider='ecuador_bank' AND (t.owner_id=$2 OR EXISTS(SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true))`,[id,userId]):await client.query(`SELECT o.id FROM workspace_bank_orders o JOIN teams t ON t.id=o.team_id
        WHERE o.bank_transfer_id=$1 AND o.requested_by=$2 AND (t.owner_id=$2 OR EXISTS (SELECT 1 FROM team_members m WHERE m.team_id=t.id AND m.user_id=$2 AND lower(m.status::text)='active' AND lower(m.role::text)='admin' AND m.workspace_billing_allowed=true))`,[id,userId]);
      if(!access.rows.length) throw new BadRequestException('Workspace billing permission required');
      if(['pending_review','verified'].includes(current.status) && current.bank_transaction_reference===ref) return this.format(current);
      if(!['awaiting_transfer','rejected'].includes(current.status)) throw new ConflictException('Transfer not payable');
      if(Number(current.amount_cents)!==withIva(6700)||current.currency!=='USD') throw new ConflictException('Invalid workspace amount');
      const data=receipt?.buffer;
      const mime=data?.subarray(0,5).toString()==='%PDF-'?'application/pdf':data?.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))?'image/png':data?.subarray(0,3).equals(Buffer.from([255,216,255]))?'image/jpeg':null;
      if(!data||!mime||data.length>5242880||receipt?.mimetype!==mime) throw new BadRequestException('PDF, PNG or JPEG receipt required (max 5 MB)');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['cortexa-bank-reference:'+ref.toLowerCase()]);
      const duplicate=await client.query(`SELECT id FROM cortexa_ec_bank_transfers WHERE id<>$1 AND status IN ('pending_review','verified') AND lower(btrim(bank_transaction_reference))=$2 LIMIT 1`,[id,ref.toLowerCase()]);
      if(duplicate.rows.length) throw new ConflictException('Bank transaction reference already submitted');
      await client.query(`INSERT INTO workspace_bank_receipts(transfer_id,uploaded_by,mime_type,receipt_data) VALUES($1,$2,$3,$4)
        ON CONFLICT(transfer_id) DO UPDATE SET uploaded_by=EXCLUDED.uploaded_by,mime_type=EXCLUDED.mime_type,receipt_data=EXCLUDED.receipt_data,uploaded_at=now()`,[id,userId,mime,data]);
    }
    const r=await client.query(`UPDATE cortexa_ec_bank_transfers SET bank_transaction_reference=$3,status='pending_review',updated_at=now()
      WHERE id=$1 AND user_id=$2 AND status IN ('awaiting_transfer','rejected') RETURNING id,reference,status,amount_cents,plan_key,offer_type,billing_period`,[id,userId,ref]);
    if(!r.rows.length) {
      const prior=await client.query(`SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 AND user_id=$2 AND offer_type='workspace' AND bank_transaction_reference=$3 AND status IN ('pending_review','verified')`,[id,userId,ref]);
      if(prior.rows.length) return this.format(prior.rows[0]);
      throw new BadRequestException('Transfer not found or already submitted');
    }
    if (r.rows[0].offer_type==='workspace') {
      const linked=await client.query(`UPDATE workspace_bank_orders SET status='pending_review',updated_at=NOW() WHERE bank_transfer_id=$1 AND requested_by=$2 AND status IN ('awaiting_transfer','rejected') RETURNING id`,[id,userId]);
      if (!linked.rows.length) throw new ConflictException('Workspace order unavailable');
    }
    return this.format(r.rows[0]);
    });
  }
  async mine(userId:string,id:string) {
    await this.schema();
    const r=await this.db.query(`SELECT t.*,COALESCE((SELECT sum(r.amount_cents) FROM crm_bank_refunds r WHERE r.transfer_id=t.id),0) AS refunded_cents,o.status AS workspace_order_status,o.workspace_instance_id,o.next_billing_at
      FROM cortexa_ec_bank_transfers t LEFT JOIN workspace_bank_orders o ON o.bank_transfer_id=t.id AND o.requested_by=t.user_id
      WHERE t.id=$1 AND t.user_id=$2`,[id,userId]);
    if(!r.rows.length)throw new NotFoundException();
    const row=r.rows[0];
    return {...this.format(row),paymentConfirmed:row.status==='verified' && row.offer_type==='regular' && ['monthly','annual'].includes(row.billing_period) && row.currency==='USD' && !!row.reviewed_at && !!row.bank_transaction_reference && !!row.subscription_id && Number(row.amount_cents)>Number(row.refunded_cents),workspaceOrderStatus:row.workspace_order_status,workspaceInstanceId:row.workspace_instance_id,nextBillingDate:row.next_billing_at,accessActivated:row.workspace_order_status==='active' && !!row.workspace_instance_id};
  }
  async adminWorkspaceReceipt(id:string) {
    const r=await this.db.query(`SELECT r.mime_type,r.receipt_data FROM workspace_bank_receipts r JOIN cortexa_ec_bank_transfers t ON t.id=r.transfer_id WHERE r.transfer_id=$1 AND t.offer_type IN ('workspace','workspace_renewal')`,[id]);
    if(!r.rows.length) throw new NotFoundException('Receipt not found');
    return r.rows[0];
  }
  async list() {await this.schema();return (await this.db.query(`SELECT t.id,t.user_id,u.email,t.plan_key,t.amount_cents,t.reference,t.bank_transaction_reference,t.status,t.created_at,t.reviewed_at,t.offer_type,t.billing_period,t.currency,COALESCE(o.team_id,c.team_id) AS team_id,COALESCE(o.workspace_type,c.workspace_type) AS workspace_type,o.status AS workspace_order_status,COALESCE(o.workspace_instance_id,c.workspace_instance_id) AS workspace_instance_id,COALESCE(o.next_billing_at,c.next_billing_at) AS next_billing_at,EXISTS(SELECT 1 FROM workspace_bank_receipts r WHERE r.transfer_id=t.id) AS has_receipt
    FROM cortexa_ec_bank_transfers t JOIN users u ON u.id=t.user_id LEFT JOIN workspace_bank_orders o ON o.bank_transfer_id=t.id AND o.requested_by=t.user_id LEFT JOIN workspace_recurring_cycles b ON b.bank_transfer_id=t.id LEFT JOIN workspace_recurring_contracts c ON c.id=b.contract_id ORDER BY t.created_at DESC LIMIT 200`)).rows;}
  // Called only after the transfer has been verified and committed. Retrying
  // setup never creates another transfer or modifies the base subscription.
  async retryWorkspaceSetup(id:string) {
    if (process.env.WORKSPACE_INSTANCE_ACTIVATION_ENABLED !== 'true') throw new ServiceUnavailableException('Workspace activation is not available');
    return this.db.transaction(async client => {
      const transfer = (await client.query(`SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 FOR UPDATE`, [id])).rows[0];
      if (!transfer || transfer.offer_type !== 'workspace' || transfer.status !== 'verified') throw new ConflictException('Verified workspace transfer required');
      const order = (await client.query(`SELECT * FROM workspace_bank_orders WHERE bank_transfer_id=$1 FOR UPDATE`, [id])).rows[0];
      if (!order || !order.paid_at || order.requested_by !== transfer.user_id || transfer.plan_key !== 'workspace:'+order.workspace_type || Number(transfer.amount_cents) !== withIva(6700) || transfer.currency !== 'USD') throw new ConflictException('Invalid workspace order');
      if (order.status === 'active' && order.workspace_instance_id) return {id,workspaceInstanceId:order.workspace_instance_id,accessActivated:true,alreadyProcessed:true};
      if (order.status !== 'paid_pending_setup') throw new ConflictException('Workspace setup unavailable');
      const team = (await client.query(`SELECT owner_id FROM teams WHERE id=$1 FOR UPDATE`, [order.team_id])).rows[0];
      if (!team) throw new ConflictException('Account unavailable');
      const sub = (await client.query(`SELECT id FROM subscriptions WHERE team_id=$1 AND provider='ecuador_bank' AND status='active' AND current_period_end>NOW() LIMIT 1`, [order.team_id])).rows[0];
      if (!sub) throw new ConflictException('Active bank subscription required');
      const contract = (await client.query(`SELECT * FROM workspace_recurring_contracts WHERE team_id=$1 AND request_key=$2 FOR UPDATE`,[order.team_id,order.request_key])).rows[0];
      if (!contract || contract.status!=='paid_pending_setup' || contract.workspace_type!==order.workspace_type || contract.provider!=='ecuador_bank' || contract.workspace_instance_id) throw new ConflictException('Paid workspace contract required');
      const instance = (await client.query(`INSERT INTO workspace_entitlements(team_id,workspace_id,user_id,created_by,source,status,activated_at) VALUES($1,$2,$3,$4,'bank_addon','active',NOW()) RETURNING id`, [order.team_id,order.workspace_type,team.owner_id,order.requested_by])).rows[0];
      await client.query(`INSERT INTO workspace_instance_members(team_id,workspace_instance_id,user_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING`, [order.team_id,instance.id,team.owner_id]);
      await client.query(`INSERT INTO workspace_instance_selection(team_id,user_id,workspace_instance_id) VALUES($1,$2,$3) ON CONFLICT(team_id,user_id) DO UPDATE SET workspace_instance_id=EXCLUDED.workspace_instance_id,updated_at=NOW()`, [order.team_id,team.owner_id,instance.id]);
      const period=(await client.query(`SELECT now() AS started, (now() AT TIME ZONE 'UTC' + interval '1 month') AT TIME ZONE 'UTC' AS ends`)).rows[0];
      await client.query(`INSERT INTO workspace_recurring_cycles(contract_id,period_start,period_end,subtotal_cents,tax_cents,currency,status,provider,provider_payment_ref,paid_at) VALUES($1,$2,$3,6700,$4,'USD','paid','ecuador_bank',$5,$6)`,[contract.id,period.started,period.ends,Number(transfer.amount_cents)-6700,transfer.id,order.paid_at]);
      await client.query(`UPDATE workspace_recurring_contracts SET status='active',workspace_instance_id=$2,current_period_start=$3,next_billing_at=$4,updated_at=now() WHERE id=$1`,[contract.id,instance.id,period.started,period.ends]);
      await client.query(`UPDATE workspace_bank_orders SET status='active',workspace_instance_id=$2,activated_at=$3,next_billing_at=$4,updated_at=NOW() WHERE id=$1`, [order.id,instance.id,period.started,period.ends]);
      return {id,workspaceInstanceId:instance.id,accessActivated:true,alreadyProcessed:false};
    });
  }
  // Caller holds the team lock; owner always retains a seat.
  private async reconcileBankSeats(client: any, teamId: string) {
    const result = await client.query(`WITH ranked AS (
      SELECT m.user_id, row_number() OVER (ORDER BY m.created_at, m.user_id) AS rn,
             greatest(t.seat_limit-1,0) AS capacity
      FROM team_members m JOIN teams t ON t.id=m.team_id
      WHERE m.team_id=$1 AND m.status='active' AND m.user_id<>t.owner_id
    ), removed AS (
      UPDATE team_members m SET status='removed',updated_at=now()
      FROM ranked r WHERE m.team_id=$1 AND m.user_id=r.user_id AND r.rn>r.capacity
      RETURNING m.user_id
    ) UPDATE users u SET token_version=coalesce(u.token_version,1)+1,updated_at=now()
      WHERE u.id IN (SELECT user_id FROM removed) RETURNING u.id`, [teamId]);
    await client.query(`WITH ranked AS (
      SELECT i.id,row_number() OVER (ORDER BY i.created_at,i.id) AS rn,
        greatest(t.seat_limit-1-(SELECT count(*) FROM team_members m WHERE m.team_id=t.id AND m.status='active' AND m.user_id<>t.owner_id),0) AS capacity
      FROM team_invitations i JOIN teams t ON t.id=i.team_id
      WHERE i.team_id=$1 AND i.status='pending' AND (i.expires_at IS NULL OR i.expires_at>now())
    ) UPDATE team_invitations i SET status='cancelled' FROM ranked r WHERE i.id=r.id AND r.rn>r.capacity`, [teamId]);
    return result.rows.map((r:any)=>r.id);
  }

  async recordRefund(id:string,adminId:string,body:any) {
    const ref=String(body?.bankReference||'').trim().toLowerCase();
    const reason=String(body?.reason||'').trim();
    if(ref.length<4 || ref.length>120 || !reason || reason.length>1000 || !['full','partial'].includes(body?.type)) throw new BadRequestException('Refund type, bank reference and reason required');
    return this.db.transaction(async client=>{
      const t=(await client.query(`SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 FOR UPDATE`,[id])).rows[0];
      if(!t || t.status!=='verified') throw new ConflictException('Only verified transfers can be refunded');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['crm-refund:'+ref]);
      const prior=(await client.query(`SELECT * FROM crm_bank_refunds WHERE bank_reference=$1`,[ref])).rows[0];
      if(prior) {
        if(prior.transfer_id!==id || prior.reason!==reason || (prior.refund_type && prior.refund_type!==body.type) || (body.type==='partial' && Number(prior.amount_cents)!==body.amountCents)) throw new ConflictException('Refund reference already used');
        return {...prior,alreadyProcessed:true};
      }
      const used=Number((await client.query(`SELECT COALESCE(sum(amount_cents),0) AS total FROM crm_bank_refunds WHERE transfer_id=$1`,[id])).rows[0].total);
      const remaining=Number(t.amount_cents)-used;
      const amount=body.type==='full'?remaining:body.amountCents;
      if(!Number.isSafeInteger(amount)||amount<=0||amount>remaining) throw new BadRequestException('Refund exceeds remaining paid amount');
      const row=(await client.query(`INSERT INTO crm_bank_refunds(transfer_id,amount_cents,bank_reference,reason,recorded_by,refund_type) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[id,amount,ref,reason,adminId,body.type])).rows[0];
      let reconciled=false;
      let removedMemberIds:string[]=[];
      if(remaining===amount && t.subscription_id && t.entitlement_period_end) {
        const sub=(await client.query(`SELECT s.* FROM subscriptions s JOIN teams tm ON tm.subscription_id=s.id WHERE s.id=$1 AND s.provider='ecuador_bank' FOR UPDATE OF s,tm`,[t.subscription_id])).rows[0];
        if(sub && new Date(sub.current_period_end).getTime()===new Date(t.entitlement_period_end).getTime()) {
          if(t.offer_type==='seat') {
            const removed=await client.query(`UPDATE team_addon_history SET disabled_at=now() WHERE bank_transfer_id=$1 AND disabled_at IS NULL RETURNING id`,[id]);
            if(removed.rows.length) {
              await client.query(`UPDATE subscriptions SET seat_limit=greatest(1,seat_limit-1),bank_recurring_cents=greatest(0,bank_recurring_cents-6700),updated_at=now() WHERE id=$1`,[sub.id]);
              await client.query(`UPDATE teams SET seat_limit=greatest(1,seat_limit-1),token_version=token_version+1 WHERE id=$1`,[sub.team_id]);
            }
            removedMemberIds=await this.reconcileBankSeats(client,sub.team_id);
          } else if(['regular','trial'].includes(t.offer_type)) {
            await client.query(`UPDATE subscriptions SET status='canceled',bank_recurring_cents=0,current_period_end=now(),updated_at=now() WHERE id=$1`,[sub.id]);
            await client.query(`UPDATE users SET payment_status='canceled',updated_at=now() WHERE id=(SELECT owner_id FROM teams WHERE id=$1)`,[sub.team_id]);
            await client.query(`UPDATE teams SET token_version=token_version+1 WHERE id=$1`,[sub.team_id]);
          }
          reconciled=true;
        }
      }
      return {...row,remainingCents:remaining-amount,entitlementReconciliationRequired:remaining===amount && !reconciled,removedMemberIds};
    });
  }
  async recurringSummary() {
    const r=(await this.db.query(`SELECT COALESCE(sum(CASE WHEN bank_billing_period='annual' THEN bank_recurring_cents/12.0 ELSE bank_recurring_cents END),0) AS mrr FROM subscriptions WHERE provider='ecuador_bank' AND status='active' AND current_period_end>now() AND bank_recurring_cents IS NOT NULL`)).rows[0];
    return {currency:'USD',mrr:Number(r.mrr)/100,arr:Number(r.mrr)*12/100};
  }
  async review(id:string,adminId:string,approve:boolean,note:string) {
    await this.schema();
    // Review and access grant must commit together; concurrent admin approvals
    // serialize on the transfer row. Never create a Nuvei recurring mandate.
    const reviewed: any = await this.db.transaction(async (client) => {
      const result = await client.query(`SELECT * FROM cortexa_ec_bank_transfers WHERE id=$1 FOR UPDATE`, [id]);
      const transfer = result.rows[0];
      if (!transfer) throw new NotFoundException('Transfer not found');
      if (transfer.offer_type === 'workspace_renewal') {
        const cycle = (await client.query(`SELECT b.*,c.team_id,c.workspace_instance_id,c.next_billing_at,c.status AS contract_status,c.provider AS contract_provider
          FROM workspace_recurring_cycles b JOIN workspace_recurring_contracts c ON c.id=b.contract_id
          WHERE b.bank_transfer_id=$1 FOR UPDATE OF b,c`,[id])).rows[0];
        if (!cycle || cycle.provider !== 'ecuador_bank' || cycle.contract_provider !== 'ecuador_bank' || transfer.plan_key !== 'workspace-renewal:'+cycle.id || transfer.currency !== 'USD' || Number(cycle.subtotal_cents)!==6700 || Number(cycle.tax_cents)!==1005 || Number(transfer.amount_cents)!==7705) throw new ConflictException('Invalid renewal payment');
        if (transfer.status==='verified') {
          if (!approve || cycle.status!=='paid' || cycle.provider_payment_ref!==id) throw new ConflictException('Renewal requires reconciliation');
          return {id,status:'verified',alreadyProcessed:true,renewal:true,workspaceInstanceId:cycle.workspace_instance_id};
        }
        if (transfer.status!=='pending_review' || cycle.status!=='pending' || !String(note||'').trim()) throw new ConflictException('Renewal not ready for review');
        if (approve) {
          if (!['active','past_due'].includes(cycle.contract_status) || new Date(cycle.next_billing_at).getTime()!==new Date(cycle.period_start).getTime()) throw new ConflictException('Renewal period changed');
          const ref=String(transfer.bank_transaction_reference||'').trim().toLowerCase();
          if (!ref || !(await client.query('SELECT 1 FROM workspace_bank_receipts WHERE transfer_id=$1',[id])).rows.length) throw new ConflictException('Receipt and bank reference required');
          await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',['cortexa-bank-reference:'+ref]);
          if ((await client.query(`SELECT 1 FROM cortexa_ec_bank_transfers WHERE id<>$1 AND status='verified' AND lower(btrim(bank_transaction_reference))=$2`,[id,ref])).rows.length) throw new ConflictException('Bank reference already verified');
          if (!(await client.query(`SELECT 1 FROM workspace_entitlements WHERE team_id=$1 AND id=$2 AND source='bank_addon' AND status='active' FOR UPDATE`,[cycle.team_id,cycle.workspace_instance_id])).rows.length) throw new ConflictException('Workspace requires reconciliation');
          await client.query(`UPDATE workspace_recurring_cycles SET status='paid',provider_payment_ref=$2,paid_at=now() WHERE id=$1`,[cycle.id,id]);
          await client.query(`UPDATE workspace_recurring_contracts SET status='active',current_period_start=$2,next_billing_at=$3,updated_at=now() WHERE id=$1`,[cycle.contract_id,cycle.period_start,cycle.period_end]);
        }
        await client.query(`UPDATE cortexa_ec_bank_transfers SET status=$2,reviewed_by=$3,reviewed_at=now(),review_note=$4,updated_at=now() WHERE id=$1`,[id,approve?'verified':'rejected',adminId,String(note).slice(0,1000)]);
        return {id,status:approve?'verified':'rejected',renewal:true,workspaceInstanceId:cycle.workspace_instance_id,nextBillingDate:approve?cycle.period_end:cycle.next_billing_at};
      }
      if (transfer.status === 'verified' && transfer.offer_type === 'workspace') {
        if (!approve) throw new ConflictException('Verified payment cannot be rejected');
        const order = (await client.query('SELECT status,workspace_instance_id FROM workspace_bank_orders WHERE bank_transfer_id=$1',[id])).rows[0];
        if (!order) throw new ConflictException('Workspace order unavailable');
        const active = order.status === 'active' && !!order.workspace_instance_id;
        return {id,reference:transfer.reference,status:'verified',alreadyProcessed:true,accessActivated:active,workspaceInstanceId:order.workspace_instance_id,setupPending:!active && order.status === 'paid_pending_setup'};
      }
      if (transfer.status === 'verified' && !approve) throw new ConflictException('Verified payment cannot be rejected');
      if (transfer.status === 'verified') return {id,reference:transfer.reference,status:'verified',alreadyProcessed:true,accessActivated:true};
      if (transfer.status !== 'pending_review') throw new BadRequestException('Request not pending review');
      if (approve && transfer.bank_transaction_reference) {
        const ref = String(transfer.bank_transaction_reference).trim().toLowerCase();
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['cortexa-bank-reference:'+ref]);
        const duplicate = await client.query(`SELECT id FROM cortexa_ec_bank_transfers WHERE id<>$1 AND status='verified' AND lower(btrim(bank_transaction_reference))=$2 LIMIT 1`, [id,ref]);
        if (duplicate.rows.length) throw new ConflictException('Bank transaction reference already verified');
      }
      if (transfer.offer_type === 'seat') {
        const sub = (await client.query(`SELECT s.* FROM subscriptions s JOIN teams t ON t.subscription_id=s.id WHERE s.id=$1 AND s.provider='ecuador_bank' AND s.status='active' AND s.current_period_end>now() AND s.bank_billing_period='monthly' FOR UPDATE OF s,t`,[transfer.subscription_id])).rows[0];
        if (approve) {
          if (!sub || !transfer.bank_transaction_reference || Number(transfer.amount_cents)!==7705 || transfer.currency!=='USD' || sub.bank_recurring_cents==null) throw new ConflictException('Seat payment requires reconciliation');
          await client.query(`UPDATE cortexa_ec_bank_transfers SET entitlement_period_end=$2 WHERE id=$1`,[id,sub.current_period_end]);
          await client.query(`INSERT INTO team_addon_history(team_id,addon_key,enabled_at,bank_transfer_id) VALUES($1,'seat',now(),$2)`,[sub.team_id,id]);
          await client.query(`UPDATE subscriptions SET seat_limit=seat_limit+1,bank_recurring_cents=bank_recurring_cents+6700,updated_at=now() WHERE id=$1`,[sub.id]);
          await client.query(`UPDATE teams SET seat_limit=seat_limit+1,token_version=token_version+1 WHERE id=$1`,[sub.team_id]);
        }
        await client.query(`UPDATE cortexa_ec_bank_transfers SET status=$2,reviewed_by=$3,reviewed_at=now(),review_note=$4 WHERE id=$1`,[id,approve?'verified':'rejected',adminId,note]);
        return {id,status:approve?'verified':'rejected',accessActivated:approve};
      }
      if (transfer.offer_type === 'workspace') {
        const orderResult=await client.query(`SELECT * FROM workspace_bank_orders WHERE bank_transfer_id=$1 FOR UPDATE`,[id]);
        const order=orderResult.rows[0];
        if (!order || order.requested_by!==transfer.user_id || transfer.plan_key!=='workspace:'+order.workspace_type || Number(transfer.amount_cents)!==withIva(6700) || transfer.currency!=='USD' || !transfer.bank_transaction_reference) throw new ConflictException('Workspace payment data failed validation');
        if(!String(note||'').trim()) throw new BadRequestException('Review note required');
        if(order.status!=='pending_review') throw new ConflictException('Workspace order not pending review');
        if(approve && !(await client.query('SELECT 1 FROM workspace_bank_receipts WHERE transfer_id=$1',[id])).rows.length) throw new ConflictException('Workspace receipt required');
        // Do not modify the base subscription or activate an unsafe workspace.
        const status=approve?'verified':'rejected';
        await client.query(`UPDATE cortexa_ec_bank_transfers SET status=$2,reviewed_by=$3,reviewed_at=NOW(),review_note=$4,updated_at=NOW() WHERE id=$1`,[id,status,adminId,String(note||'').slice(0,1000)]);
        await client.query(`UPDATE workspace_bank_orders SET status=$2,paid_at=CASE WHEN $2='paid_pending_setup' THEN NOW() ELSE NULL END,updated_at=NOW() WHERE id=$1`,[order.id,approve?'paid_pending_setup':'rejected']);
        if (approve) {
          await client.query(`INSERT INTO workspace_recurring_contracts(team_id,requested_by,workspace_type,request_key,provider,status) VALUES($1,$2,$3,$4,'ecuador_bank','paid_pending_setup')`,[order.team_id,order.requested_by,order.workspace_type,order.request_key]);
        }
        return {id,reference:transfer.reference,status,accessActivated:false,setupPending:approve};
      }
      if (!approve) {
        const rejected = await client.query(`UPDATE cortexa_ec_bank_transfers
          SET status='rejected',reviewed_by=$2,reviewed_at=NOW(),review_note=$3,updated_at=NOW()
          WHERE id=$1 RETURNING id,status,reference`,[id,adminId,String(note||'').slice(0,1000)]);
        return {...rejected.rows[0],accessActivated:false};
      }
      const isTrial = transfer.offer_type === 'trial';
      const baseExpected = (transfer.billing_period==='annual' && transfer.plan_key==='solo' && !isTrial ? 80400 : isTrial ? TRIAL_FEES[transfer.plan_key] : AMOUNTS[transfer.plan_key]);
      if (!baseExpected || transfer.currency !== 'USD'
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
      const extra = Number((await client.query(`SELECT count(*)::int AS n FROM team_addon_history WHERE team_id=$1 AND addon_key='seat' AND disabled_at IS NULL AND bank_transfer_id IS NOT NULL`,[teamId])).rows[0].n);
      if(extra && (isTrial || transfer.billing_period==='annual')) throw new ConflictException('Extra seats require monthly renewal');
      if(withIva(baseExpected+extra*6700)!==Number(transfer.amount_cents)) throw new ConflictException('Payment quote no longer matches seat count');
      const seatLimit=seats[transfer.plan_key]+extra;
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
      const recurring = isTrial ? 0 : (transfer.billing_period==='annual'?80400:AMOUNTS[transfer.plan_key]+extra*6700);
      await client.query(`UPDATE subscriptions SET bank_recurring_cents=$2,bank_billing_period=$3 WHERE id=$1`,[subId,recurring,transfer.billing_period]);
      await client.query(`UPDATE cortexa_ec_bank_transfers SET subscription_id=$2, entitlement_period_end=$3 WHERE id=$1`,[id,subId,end]);
      await this.reconcileBankSeats(client,teamId);
      const reviewed=await client.query(`UPDATE cortexa_ec_bank_transfers
        SET status='verified',reviewed_by=$2,reviewed_at=NOW(),review_note=$3,updated_at=NOW()
        WHERE id=$1 RETURNING id,status,reference`,[id,adminId,String(note||'').slice(0,1000)]);
      if (!isTrial && transfer.offer_type === 'regular' && ['monthly','annual'].includes(transfer.billing_period)) {
        await recordBankFirstPayment(client, transfer.user_id, id);
      }
      return {...reviewed.rows[0],accessActivated:true,subscriptionId:subId,paidThrough:end,trial:isTrial,autoRenew:false};
    });
    // Payment is committed before setup. A setup failure must not roll back
    // verification or prompt the customer to transfer again.
    if (approve && reviewed.setupPending) {
      try {
        const setup = await this.retryWorkspaceSetup(id);
        return {...reviewed,...setup,setupPending:false,alreadyProcessed:!!reviewed.alreadyProcessed || setup.alreadyProcessed};
      } catch (error) {
        this.logger.warn(`Workspace setup pending for verified transfer ${id}: ${error instanceof Error ? error.name : 'unknown error'}`);
        return {...reviewed,accessActivated:false,setupPending:true};
      }
    }
    return reviewed;
  }
}
