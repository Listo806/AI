import { Injectable, BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastClientService } from './datafast-client.service';
import { DatafastActivationService } from './datafast-activation.service';
import { datafastAmount } from './datafast-tax.util';

@Injectable()
export class DatafastVerificationService {
  constructor(private db: DatabaseService, private checkout: DatafastCheckoutService, private gateway: DatafastClientService, private activation: DatafastActivationService) {}
  async verify(userId: string, id: string, resourcePath?: string) {
    if (!this.checkout.available(userId)) throw new ServiceUnavailableException('Sandbox verification disabled');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) throw new BadRequestException('Invalid order');
    const environment=this.checkout.productionAvailable(userId)?'production':'sandbox';
    const row = (await this.db.query("SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 AND environment=$3", [id,userId,environment])).rows[0];
    if (!row) throw new NotFoundException('Order unavailable');
    const response = (status: string) => ({id, status, sandbox:environment==='sandbox', paymentConfirmed:environment==='production'&&status==='activated', sandboxVerified:environment==='sandbox'&&status==='verified'});
    if (resourcePath !== undefined && resourcePath !== `/v1/checkouts/${row.checkout_id}/payment`) throw new BadRequestException('Invalid resource path');
    if(row.status==='verified'&&environment==='production'){await this.activation.activate(userId,id);return response('activated');}
    if (['verified','activated','declined','expired'].includes(row.status)) return response(row.status);
    if (!row.checkout_id) return response('review_required');
    let result: any;
    try { result = await this.gateway.checkoutStatus(row.checkout_id); }
    catch { return response('review_required'); }
    const code = typeof result?.result?.code === 'string' && /^\d{3}\.\d{3}\.\d{3}$/.test(result.result.code) ? result.result.code : null;
    const matches = result.merchantTransactionId === row.merchant_transaction_id && result.paymentType === 'DB' && result.currency === row.currency && result.amount === datafastAmount(row.amount_cents) && typeof result.id === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(result.id);
    // Only documented sandbox approvals; all other responses require review unless explicitly pending.
    const status = matches && (environment==='production'?code==='000.000.000':['000.100.110','000.100.112'].includes(code || '')) ? 'verified' : code === '000.200.000' ? 'pending' : 'review_required';
    const safe = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9._-]{1,200}$/.test(v) ? v : null;
    const verified = await this.db.transaction(async client => {
      const current = (await client.query("SELECT status FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE",[id,userId])).rows[0];
      if (!current) throw new NotFoundException('Order unavailable');
      if (['verified','activated','declined','expired'].includes(current.status)) return response(current.status);
      if (status === 'verified') {
        // Serialize claims for the same provider payment, including across customers.
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:${environment}:${result.id}`]);
        const duplicate = await client.query("SELECT id FROM datafast_checkout_orders WHERE environment=$3 AND provider_payment_id=$1 AND id<>$2 UNION ALL SELECT id FROM datafast_renewals WHERE $3='production' AND provider_payment_id=$1",[result.id,id,environment]);
        if (duplicate.rows.length) {
          await client.query("UPDATE datafast_checkout_orders SET status='review_required',updated_at=now() WHERE id=$1",[id]);
          return response('review_required');
        }
      }
      await client.query(`UPDATE datafast_checkout_orders SET status=$2,result_code=$3,provider_payment_id=CASE WHEN $2='verified' THEN $4 ELSE provider_payment_id END,authorization_code=CASE WHEN $2='verified' THEN $5 ELSE authorization_code END,provider_reference=CASE WHEN $2='verified' THEN $6 ELSE provider_reference END,verified_at=CASE WHEN $2='verified' THEN now() ELSE verified_at END,updated_at=now() WHERE id=$1`,[id,status,code,status==='verified'?result.id:null,safe(result.resultDetails?.AuthCode),safe(result.resultDetails?.ReferenceNbr)]);
      if (environment==='sandbox' && status === 'verified' && row.registration_consent && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true' && typeof result.registrationId === 'string' && /^[A-Za-z0-9_-]{1,200}$/.test(result.registrationId)) {
        await client.query(`INSERT INTO datafast_registrations(user_id,environment,source_order_id,registration_id) VALUES($1,'sandbox',$2,$3) ON CONFLICT(environment,registration_id) DO NOTHING`,[userId,id,result.registrationId]);
      }
      return response(status);
    });
    if(environment==='production'&&verified.status==='verified'){await this.activation.activate(userId,id);return response('activated');}
    return verified;
  }
}
