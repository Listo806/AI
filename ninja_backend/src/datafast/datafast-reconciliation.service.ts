import { Injectable, BadRequestException, ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastConfigService } from './datafast-config.service';
import { DatafastActivationService } from './datafast-activation.service';
import { DatafastRecurringService } from './datafast-recurring.service';
import { randomUUID } from 'crypto';
import { approvedDatafastCode } from './datafast-result.util';

@Injectable()
export class DatafastReconciliationService {
  constructor(private db: DatabaseService, private config: DatafastConfigService, private activation: DatafastActivationService, private recurring: DatafastRecurringService) {}
  async run(customer: string, kind: string, id: string, actor: string) {
    if (process.env.DATAFAST_RECONCILIATION_ENABLED !== 'true') throw new ServiceUnavailableException('Reconciliation disabled');
    if (!['checkout','renewal'].includes(kind) || !/^[0-9a-f-]{36}$/i.test(actor || '')) throw new BadRequestException('Invalid request');
    const renewal=kind==='renewal';
    const row=(await this.db.query(renewal ? `SELECT r.*,g.environment FROM datafast_renewals r JOIN datafast_registrations g ON g.id=r.registration_id WHERE r.id=$1 AND g.user_id=$2` : `SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2`,[id,customer])).rows[0];
    if(!row) throw new NotFoundException('Payment unavailable');
    if(row.v53_case) throw new ConflictException('Certification blocked: verify v53 order via its owner and certification evidence');
    const cfg=this.config.requireCheckout();
    if(cfg.env!==row.environment || (!renewal && row.environment==='sandbox' && row.certification_phase!=null && row.certification_phase!==cfg.phase)) throw new ConflictException('Environment mismatch');
    const merchant=renewal?id:row.merchant_transaction_id;
    const base=renewal?process.env.DATAFAST_RECURRING_BASE_URL:cfg.baseUrl;
    const entity=renewal?process.env.DATAFAST_RECURRING_ENTITY_ID:cfg.entityId;
    const token=renewal?process.env.DATAFAST_RECURRING_ACCESS_TOKEN:cfg.token;
    if(!base||!entity||!token||(renewal&&(row.environment!=='production'||base!=='https://eu-prod.oppwa.com'||entity===cfg.entityId))) throw new ServiceUnavailableException('Gateway configuration unavailable');
    const url=new URL('/v1/query',base); url.searchParams.set('entityId',entity);url.searchParams.set('merchantTransactionId',merchant);
    let records:any[]=[]; let outcome='gateway_unavailable';
    try {
      const res=await fetch(url,{headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(20000)});
      const data=await res.json();
      if(res.ok && Array.isArray(data?.payments)){records=data.payments;outcome='manual_review';}
    } catch { /* Never retry a debit or expose gateway payload. */ }
    const p=records.length===1?records[0]:null;
    const approved=!!p && p.merchantTransactionId===merchant && p.paymentType==='DB' && p.currency==='USD' && p.amount===(Number(row.amount_cents)/100).toFixed(2) && /^[A-Za-z0-9_-]{1,200}$/.test(p.id||'') && (!row.provider_payment_id||row.provider_payment_id===p.id) && approvedDatafastCode(row.environment,row.certification_phase ?? cfg.phase,p.result?.code);
    if(approved) outcome='gateway_verified';
    // Recover only an independently verified debit for the original billing period.
    if (approved && renewal) {
      try { await this.recurring.finalizeVerifiedRenewal(id,p.id,p.result.code); outcome='renewal_recovered'; }
      catch { outcome='renewal_requires_review'; }
    }
    if(approved && !renewal) {
      await this.db.transaction(async c=>{
        const current=(await c.query('SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,customer])).rows[0];
        if(!current || current.environment!==row.environment || current.amount_cents!==row.amount_cents || current.merchant_transaction_id!==merchant || (current.provider_payment_id&&current.provider_payment_id!==p.id)) throw new ConflictException('Order changed');
        if(!['created','pending','review_required','verified'].includes(current.status)) return;
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:${row.environment}:${p.id}`]);
        const duplicate=await c.query('SELECT id FROM datafast_checkout_orders WHERE environment=$1 AND provider_payment_id=$2 AND id<>$3 UNION ALL SELECT id FROM datafast_renewals WHERE $1=\'production\' AND provider_payment_id=$2 UNION ALL SELECT id FROM datafast_sandbox_recurring_tests WHERE $1=\'sandbox\' AND provider_payment_id=$2',[row.environment,p.id,id]);
        if(duplicate.rows.length) throw new ConflictException('Duplicate gateway payment');
        await c.query("UPDATE datafast_checkout_orders SET status='verified',certification_phase=COALESCE(certification_phase,$4),provider_payment_id=$2,result_code=$3,verified_at=COALESCE(verified_at,now()),updated_at=now() WHERE id=$1",[id,p.id,p.result.code,cfg.phase]);
        if (row.environment==='sandbox' && current.registration_consent && cfg.phase===2 && process.env.DATAFAST_TOKENIZATION_ENABLED==='true' &&
            typeof p.registrationId==='string' && /^[A-Za-z0-9_-]{1,200}$/.test(p.registrationId)) {
          await c.query(`INSERT INTO datafast_registrations(user_id,environment,source_order_id,registration_id)
            VALUES($1,'sandbox',$2,$3) ON CONFLICT(environment,registration_id) DO NOTHING`,[customer,id,p.registrationId]);
        }
      });
      if(row.environment==='production' && process.env.DATAFAST_ACTIVATION_ENABLED==='true') {
        try { await this.activation.activate(customer,id); outcome='activated'; } catch { outcome='activation_requires_review'; }
      }
    }
    await this.db.query(`INSERT INTO datafast_admin_cases(${renewal?'renewal_id':'checkout_id'},actor_id,action,amount_cents,note,request_id) VALUES($1,$2,'reconciliation_note',0,$3,$4)`,[id,actor,`Gateway reconciliation: ${outcome}; records=${records.length}`,randomUUID()]);
    return {outcome, moneyMoved:false, renewalRequiresManualReview:renewal && outcome!=='renewal_recovered', records:records.length};
  }
}
