import { Injectable, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastClientService } from './datafast-client.service';
import { DatafastActivationService } from './datafast-activation.service';
import { datafastAmount } from './datafast-tax.util';
import { DatafastConfigService } from './datafast-config.service';
import { requireE2eRun } from './datafast-e2e-guard';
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
    const response = (status: string) => ({id, status, sandbox:environment==='sandbox', paymentConfirmed:environment==='production'&&status==='activated', sandboxVerified:environment==='sandbox'&&status==='verified'});
    if (resourcePath !== undefined && resourcePath !== `/v1/checkouts/${row.checkout_id}/payment`) throw new BadRequestException('Invalid resource path');
    const finishSandbox=async (r:ReturnType<typeof response>)=>{
      if(environment==='sandbox'&&r.status==='verified'&&row.e2e_run_id) {
        const test=await this.e2e.activate(userId,id);
        return {...r,sandboxActivated:true,testActivation:test};
      }
      return r;
    };
    if(row.status==='verified'&&environment==='production'){await this.activation.activate(userId,id);return response('activated');}
    if (['verified','activated','declined','expired'].includes(row.status)) return finishSandbox(response(row.status));
    if (!row.checkout_id) return response('review_required');
    if (environment==='sandbox' && row.certification_phase != null && row.certification_phase !== this.config.requireCheckout().phase) return response('review_required');
    let result: any;
    try { result = await this.gateway.checkoutStatus(row.checkout_id); }
    catch { return response('review_required'); }
    const code = datafastResultCode(result);
    const matches = result.merchantTransactionId === row.merchant_transaction_id && result.paymentType === 'DB' && result.currency === row.currency && result.amount === datafastAmount(Number(row.amount_cents)) && typeof result.id === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(result.id);
    // Only documented sandbox approvals; all other responses require review unless explicitly pending.
    const status = matches && approvedDatafastCode(environment,row.certification_phase ?? this.config.requireCheckout().phase,code) ? 'verified' : code === '000.200.000' ? 'pending' : 'review_required';
    const safe = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(v) ? v : null;
    const verified = await this.db.transaction(async client => {
      const current = (await client.query("SELECT status FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE",[id,userId])).rows[0];
      if (!current) throw new NotFoundException('Order unavailable');
      if (['verified','activated','declined','expired'].includes(current.status)) return response(current.status);
      if (status === 'verified') {
        // Serialize claims for the same provider payment, including across customers.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:${environment}:${result.id}`]);
        const duplicate = await client.query("SELECT id FROM datafast_checkout_orders WHERE environment=$3 AND provider_payment_id=$1 AND id<>$2 UNION ALL SELECT id FROM datafast_renewals WHERE $3='production' AND provider_payment_id=$1 UNION ALL SELECT id FROM datafast_sandbox_recurring_tests WHERE $3='sandbox' AND provider_payment_id=$1",[result.id,id,environment]);
        if (duplicate.rows.length) {
          await client.query("UPDATE datafast_checkout_orders SET status='review_required',updated_at=now() WHERE id=$1",[id]);
          return response('review_required');
        }
      }
      await client.query(`UPDATE datafast_checkout_orders SET status=$2,certification_phase=CASE WHEN $2='verified' THEN COALESCE(certification_phase,$7) ELSE certification_phase END,result_code=$3,provider_payment_id=CASE WHEN $2='verified' THEN $4 ELSE provider_payment_id END,authorization_code=CASE WHEN $2='verified' THEN $5 ELSE authorization_code END,provider_reference=CASE WHEN $2='verified' THEN $6 ELSE provider_reference END,verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END,updated_at=now() WHERE id=$1`,[id,status,code,status==='verified'?result.id:null,safe(result.resultDetails?.AuthCode ?? result.resultDetails?.Authcode),safe(result.resultDetails?.ReferenceNbr ?? result.resultDetails?.ReferenceNo),this.config.requireCheckout().phase]);
      if (environment==='sandbox' && status === 'verified' && this.config.requireCheckout().phase===2 && row.registration_consent && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true' && typeof result.registrationId === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(result.registrationId)) {
        await client.query(`INSERT INTO datafast_registrations(user_id,environment,source_order_id,registration_id) VALUES($1,'sandbox',$2,$3) ON CONFLICT(environment,registration_id) DO NOTHING`,[userId,id,result.registrationId]);
      }
      return response(status);
    });
    if(environment==='production'&&verified.status==='verified'){await this.activation.activate(userId,id);return response('activated');}
    return finishSandbox(verified);
  }
}
