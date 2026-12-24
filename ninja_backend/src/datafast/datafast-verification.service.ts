import { requireV53Account, v53GatewayMatches, v53Declined } from './datafast-v53.guard';
import { recordV53Evidence } from './datafast-v53-evidence';
import { Injectable, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastClientService } from './datafast-client.service';
import { DatafastActivationService } from './datafast-activation.service';
import { datafastAmount } from './datafast-tax.util';
import { DatafastConfigService } from './datafast-config.service';
import { certificationExportEnabled, requirePhase2Certification, recordPhase2Evidence } from './datafast-phase2-evidence';
import { requireE2eAccount, requireE2eRun } from './datafast-e2e-guard';
import { DatafastE2eService } from './datafast-e2e.service';
import { approvedDatafastCode, datafastResultCode } from './datafast-result.util';

@Injectable()
export class DatafastVerificationService {
  constructor(private db: DatabaseService, private checkout: DatafastCheckoutService, private gateway: DatafastClientService, private activation: DatafastActivationService, private config: DatafastConfigService, private e2e: DatafastE2eService) {}
  async verify(userId: string, id: string, resourcePath?: string) {
    if (!this.checkout.available(userId)) throw new ServiceUnavailableException('Sandbox verification disabled');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid order');
    const environment=this.checkout.productionAvailable(userId)?'production':'sandbox';
    const row = (await this.db.query("SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 AND environment=$3", [id,userId,environment])).rows[0];
    if (!row) throw new NotFoundException('Order unavailable');
    if(row.e2e_run_id && (environment!=='sandbox' || await requireE2eRun(this.db)!==row.e2e_run_id)) throw new ServiceUnavailableException('E2E blocked: order belongs to a different isolated run');
    const capture=certificationExportEnabled() && !!row.e2e_run_id && row.certification_phase===2 && environment==='sandbox';
    if(row.v53_case&&!capture) throw new ServiceUnavailableException('Certification blocked: v53 evidence required');
    if(capture) {
      requirePhase2Certification(this.config.requireCheckout());
      await this.db.transaction(c=>row.v53_case?requireV53Account(c,userId,this.config.requireCheckout(),row.e2e_run_id):requireE2eAccount(c,row.e2e_run_id,userId,row.quoted_team_id));
    }
    const response = (status: string) => ({id, status, sandbox:environment==='sandbox', paymentConfirmed:environment==='production'&&status==='activated', sandboxVerified:environment==='sandbox'&&status==='verified',...(capture?{phase2CertificationExport:true}:{}),...(row.v53_case?{v53Case:row.v53_case}:{})});
    if (resourcePath !== undefined && resourcePath !== `/v1/checkouts/${row.checkout_id}/payment`) throw new BadRequestException('Invalid resource path');
    const finishSandbox=async (r:ReturnType<typeof response>)=>{
      if(environment==='sandbox'&&r.status==='verified'&&row.e2e_run_id&&!row.v53_case) {
        const test=await this.e2e.activate(userId,id);
        return {...r,sandboxActivated:true,testActivation:test};
      }
      return r;
    };
    // The old validation rejection remains review_required in the ledger and
    // evidence. Only an explicitly reconciled, non-reusable Sandbox attempt
    // may release its matching browser session marker. No new gateway call.
    const closedValidation=(current:any)=>current?.v53_validation_closed_at!=null&&row.v53_case==='decline'&&environment==='sandbox';
    const closedResponse=()=>({...response('review_required'),v53ValidationClosed:true as const});
    if(closedValidation(row)) return closedResponse();
    if(row.status==='verified'&&environment==='production'){await this.activation.activate(userId,id);return response('activated');}
    if (['verified','activated','declined','expired'].includes(row.status)) return finishSandbox(response(row.status));
    if (!row.checkout_id) return response('review_required');
    if (environment==='sandbox' && row.certification_phase != null && row.certification_phase !== this.config.requireCheckout().phase) return response('review_required');
    let result: any, httpStatus=200;
    try {
      if(capture) {const evidence=await this.gateway.certificationCheckoutStatus(row.checkout_id); result=evidence.response; httpStatus=evidence.httpStatus;}
      else result = await this.gateway.checkoutStatus(row.checkout_id);
    }
    catch { return response('review_required'); }
    const code = datafastResultCode(result);
    const matchesBase = result.merchantTransactionId === row.merchant_transaction_id && result.paymentType === 'DB' && result.currency === row.currency && result.amount === datafastAmount(Number(row.amount_cents)) && typeof result.id === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(result.id);
    const matches=matchesBase&&(!row.v53_case||v53GatewayMatches(row,result));
    const record=row.v53_case?recordV53Evidence:recordPhase2Evidence;
    // Only documented sandbox approvals; all other responses require review unless explicitly pending.
    const httpOK=httpStatus>=200&&httpStatus<300;
    const status = v53Declined(row,code,matches,httpStatus)?'declined':httpOK && matches && approvedDatafastCode(environment,row.certification_phase ?? this.config.requireCheckout().phase,code) ? 'verified' : httpOK && code === '000.200.000' ? 'pending' : 'review_required';
    const safe = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(v) ? v : null;
    const verified = await this.db.transaction(async client => {
      const current = (await client.query("SELECT status,v53_validation_closed_at FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE",[id,userId])).rows[0];
      if (!current) throw new NotFoundException('Order unavailable');
      // A verification started before operator closure must never rewrite the archived evidence.
      if(closedValidation(current)) return closedResponse();
      if (['verified','activated','declined','expired'].includes(current.status)) return response(current.status);
      if (status === 'verified') {
        // Serialize claims for the same provider payment, including across customers.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:${environment}:${result.id}`]);
        const duplicate = await client.query("SELECT id FROM datafast_checkout_orders WHERE environment=$3 AND provider_payment_id=$1 AND id<>$2 UNION ALL SELECT id FROM datafast_renewals WHERE $3='production' AND provider_payment_id=$1 UNION ALL SELECT id FROM datafast_sandbox_recurring_tests WHERE $3='sandbox' AND provider_payment_id=$1",[result.id,id,environment]);
        if (duplicate.rows.length) {
          await client.query("UPDATE datafast_checkout_orders SET status='review_required',updated_at=now() WHERE id=$1",[id]);
          if(capture) await record(client,row,result,httpStatus,matches,'review_required');
          return response('review_required');
        }
      }
      await client.query(`UPDATE datafast_checkout_orders SET status=$2,certification_phase=CASE WHEN $2='verified' THEN COALESCE(certification_phase,$7) ELSE certification_phase END,result_code=$3,provider_payment_id=CASE WHEN $2='verified' THEN $4 ELSE provider_payment_id END,authorization_code=CASE WHEN $2='verified' THEN $5 ELSE authorization_code END,provider_reference=CASE WHEN $2='verified' THEN $6 ELSE provider_reference END,verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END,updated_at=now() WHERE id=$1`,[id,status,code,status==='verified'?result.id:null,safe(result.resultDetails?.AuthCode ?? result.resultDetails?.Authcode),safe(result.resultDetails?.ReferenceNbr ?? result.resultDetails?.ReferenceNo),this.config.requireCheckout().phase]);
      if (environment==='sandbox' && status === 'verified' && this.config.requireCheckout().phase===2 && row.registration_consent && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true' && typeof result.registrationId === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(result.registrationId)) {
        await client.query(`INSERT INTO datafast_registrations(user_id,environment,source_order_id,registration_id) VALUES($1,'sandbox',$2,$3) ON CONFLICT(environment,registration_id) DO NOTHING`,[userId,id,result.registrationId]);
      }
      if(capture) await record(client,row,result,httpStatus,matches,status);
      return response(status);
    });
    if(environment==='production'&&verified.status==='verified'){await this.activation.activate(userId,id);return response('activated');}
    return finishSandbox(verified);
  }

  // Owner-only evidence: never re-execute checkout or activation to download.
  async phase2Evidence(userId:string,id:string) {
    requirePhase2Certification(this.config.requireCheckout());
    if(!this.checkout.available(userId)) throw new NotFoundException('Certification order unavailable');
    const run=await requireE2eRun(this.db);
    return this.db.transaction(async c=>{
      const row=(await c.query(`SELECT id,quoted_team_id,v53_case FROM datafast_checkout_orders
        WHERE id=$1 AND user_id=$2 AND e2e_run_id=$3 AND environment='sandbox' AND certification_phase=2`,[id,userId,run])).rows[0];
      if(!row) throw new NotFoundException('Certification order unavailable');
      if(row.v53_case) await requireV53Account(c,userId,this.config.requireCheckout(),run);
      else await requireE2eAccount(c,run,userId,row.quoted_team_id);
      const ev=(await c.query(`SELECT http_status,gateway_matches,verification_status,response_json,registration_returned,captured_at
         FROM ${row.v53_case?'datafast_v53_evidence':'datafast_phase2_certification_evidence'} WHERE order_id=$1 AND user_id=$2 AND run_id=$3`,[id,userId,run])).rows[0];
      if(!ev) throw new NotFoundException('No captured JSON; run payment verification first or collect an already verified order');
      return {environment:'sandbox',phase:2,orderId:id,runId:run,redacted:true,...(row.v53_case?{v53Case:row.v53_case}:{}),httpStatus:ev.http_status,gatewayMatches:ev.gateway_matches,verificationStatus:ev.verification_status,registrationReturned:ev.registration_returned,capturedAt:ev.captured_at,response:ev.response_json};
    });
  }

  // Recovery for a Phase 2 order verified before v51 was deployed. Only GET at
  // gateway; prove prior approved payment identity and amount before recording.
  async collectPhase2Evidence(userId:string,id:string) {
    requirePhase2Certification(this.config.requireCheckout());
    if(!this.checkout.available(userId)) throw new NotFoundException('Certification order unavailable');
    const run=await requireE2eRun(this.db);
    const row=await this.db.transaction(async c=>{
      const r=(await c.query(`SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 AND e2e_run_id=$3
        AND environment='sandbox' AND certification_phase=2 AND status='verified'`,[id,userId,run])).rows[0];
      if(!r) throw new NotFoundException('Verified certification order unavailable');
      if(r.v53_case) throw new ServiceUnavailableException('Certification blocked: v53 evidence is collected at verification');
      await requireE2eAccount(c,run,userId,r.quoted_team_id);
      return r;
    });
    if((await this.db.query("SELECT 1 FROM datafast_phase2_certification_evidence WHERE order_id=$1 AND verification_status='verified'",[id])).rows.length) return this.phase2Evidence(userId,id);
    const result=await this.gateway.certificationCheckoutStatus(row.checkout_id);
    const r:any=result.response;
    if(result.httpStatus<200||result.httpStatus>=300||r.id!==row.provider_payment_id||r.merchantTransactionId!==row.merchant_transaction_id||
      r.paymentType!=='DB'||r.currency!==row.currency||r.amount!==datafastAmount(Number(row.amount_cents))||!approvedDatafastCode('sandbox',2,datafastResultCode(r)))
      throw new ServiceUnavailableException('Certification blocked: gateway response does not match previously verified order');
    await this.db.transaction(async c=>{
      await requireE2eAccount(c,run,userId,row.quoted_team_id);
      const current=(await c.query("SELECT status,provider_payment_id FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 AND e2e_run_id=$3 FOR UPDATE",[id,userId,run])).rows[0];
      if(current?.status!=='verified'||current.provider_payment_id!==r.id) throw new ServiceUnavailableException('Certification order changed');
      await recordPhase2Evidence(c,row,r,result.httpStatus,true,'verified');
    });
    return this.phase2Evidence(userId,id);
  }
}
