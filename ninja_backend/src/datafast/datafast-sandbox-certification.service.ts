import { v53User, requireV53Account, v53GatewayMatches, merchantCustomerId } from './datafast-v53.guard';
import { phase2Projection } from './datafast-phase2-evidence';
import { BadRequestException, ConflictException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastConfigService } from './datafast-config.service';
import { DatafastClientService } from './datafast-client.service';
import { phase2Fields } from './datafast-phase2.util';
import { datafastAmount, datafastTaxFields } from './datafast-tax.util';
import { approvedDatafastCode, datafastResultCode } from './datafast-result.util';

const TEST_COLUMNS = 'id,source_order_id,amount_cents,status,result_code,provider_payment_id,created_at,updated_at,v53_response_json,(SELECT o.v53_case FROM datafast_checkout_orders o WHERE o.id=datafast_sandbox_recurring_tests.source_order_id) AS v53_case';

/** One explicit, isolated test per verified sandbox checkout. Never activates or renews
 * a subscription and never automatically retries a gateway debit. */
@Injectable()
export class DatafastSandboxCertificationService {
  constructor(private db: DatabaseService, private checkout: DatafastCheckoutService,
    private config: DatafastConfigService, private gateway: DatafastClientService) {}

  private guard(userId: string) {
    if (!this.checkout.available(userId) || this.checkout.productionAvailable(userId) ||
        process.env.DATAFAST_TOKENIZATION_ENABLED !== 'true') {
      throw new ServiceUnavailableException('Sandbox recurring certification unavailable');
    }
    return this.config.requireSandboxRecurring();
  }

  async status(userId: string, orderId: string) {
    this.guard(userId);
    if(v53User(userId)) await this.db.transaction(c=>requireV53Account(c,userId,this.config.requireCheckout()));
    const test = (await this.db.query(`SELECT ${TEST_COLUMNS} FROM datafast_sandbox_recurring_tests WHERE source_order_id=$1 AND user_id=$2`, [orderId,userId])).rows[0];
    if (!test) throw new NotFoundException('Certification test unavailable');
    if(test.v53_case&&!v53User(userId)) throw new ServiceUnavailableException('Certification blocked: v53 account not enabled');
    return { ...test, sandbox: true, subscriptionChanged: false, retryAllowed: false };
  }

  async run(userId: string, orderId: string, input: any, ip: string) {
    const cfg = this.guard(userId);
    if (input?.consent !== true) throw new BadRequestException('Explicit sandbox debit consent required');
    // Claim transactionally, before the outbound request. A second request returns
    // the existing result, even after a restart, network timeout, or concurrent click.
    const claim = await this.db.transaction(async c => {
      const u = (await c.query('SELECT email FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE', [userId])).rows[0];
      if (!u) throw new NotFoundException('Customer unavailable');
      const existing = (await c.query(`SELECT ${TEST_COLUMNS} FROM datafast_sandbox_recurring_tests WHERE source_order_id=$1 AND user_id=$2`, [orderId,userId])).rows[0];
      if (existing) {
        if(existing.v53_case&&!v53User(userId))throw new ServiceUnavailableException('Certification blocked: v53 account not enabled');
        return { existing, order: null, fields: null, test: null };
      }
      const order = (await c.query(`SELECT o.*,r.id AS method_id,r.registration_id FROM datafast_checkout_orders o
        JOIN datafast_registrations r ON r.source_order_id=o.id AND r.user_id=o.user_id AND r.environment=o.environment
        WHERE o.id=$1 AND o.user_id=$2 AND o.environment='sandbox' AND o.certification_phase=2
          AND o.status='verified' AND o.result_code='000.100.112' AND o.registration_consent
          AND r.disabled_at IS NULL AND r.revoked_at IS NULL
        ORDER BY r.created_at DESC LIMIT 1 FOR UPDATE OF o,r`, [orderId,userId])).rows[0];
      if (!order || !/^[A-Za-z0-9_-]{1,200}$/.test(order.registration_id)) {
        throw new ConflictException('A verified Phase 2 sandbox checkout with consented registration is required');
      }
      if(order.v53_case||v53User(userId)){
        if(order.v53_case!=='tokenized') throw new ConflictException('Certification blocked: tokenized v53 purchase required');
        await requireV53Account(c,userId,this.config.requireCheckout(),order.e2e_run_id);
      }
      const amount = Number(order.amount_cents);
      if (!Number.isSafeInteger(amount) || amount<1 || amount>5000 || input?.acceptedAmountCents!==amount) {
        throw new ConflictException('Confirm the original sandbox amount (maximum USD 50)');
      }
      const taxes = {zeroRatedCents:Number(order.zero_rated_cents),taxableCents:Number(order.taxable_cents),vatCents:Number(order.vat_cents)};
      const taxFields = datafastTaxFields(amount,taxes);
      // Collect real certification payer input again; never fabricate identity, IP,
      // or persist the profile in the certification records. For unattended live
      // renewals obtain Datafast's explicit rules for these fields separately.
      const fields = { ...phase2Fields(input,userId,u.email,ip,order.plan_key,order.billing_period,
        taxes.zeroRatedCents+taxes.taxableCents,cfg.channel), ...taxFields };
      const test = (await c.query(`INSERT INTO datafast_sandbox_recurring_tests(source_order_id,registration_id,user_id,amount_cents,status)
        VALUES($1,$2,$3,$4,'sending') RETURNING id`, [orderId,order.method_id,userId,amount])).rows[0];
      return { existing:null,order,fields,test };
    });
    if (claim.existing) return { ...claim.existing, sandbox:true, subscriptionChanged:false, retryAllowed:false };
    const {order, fields, test} = claim;
    if (!order || !fields || !test) throw new ConflictException('Certification claim unavailable');
    let result: any = null;
    try {
      result = await this.gateway.sandboxRecurring(order.registration_id, {
        ...fields, amount:datafastAmount(Number(order.amount_cents)),currency:'USD',paymentType:'DB',
        merchantTransactionId:test.id,recurringType:'REPEATED','risk.parameters[USER_DATA1]':'REPEATED',
        'risk.parameters[USER_DATA2]':cfg.channel,
      });
    } catch { /* A timeout may have reached the gateway. Never retry. */ }
    await this.record(test.id, Number(order.amount_cents), result, order.v53_case?order:undefined);
    return this.status(userId,orderId);
  }

  /** A read-only gateway query, never a repeat POST to registrations/payments. */
  async reconcile(userId: string, orderId: string) {
    const test = await this.status(userId,orderId);
    if (test.status==='verified') return test;
    if (test.status==='sending' && Date.now()-new Date(test.updated_at).getTime()<120000) {
      throw new ConflictException('Certification request may still be processing');
    }
    let result: any = null;
    try {
      const response = await this.gateway.sandboxRecurringStatus(test.id);
      if (Array.isArray(response.payments) && response.payments.length===1) result=response.payments[0];
    } catch { /* Unavailable query: preserve conservative state. */ }
    let v53Order:any;
    if(test.v53_case){
      v53Order=(await this.db.query("SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 AND v53_case='tokenized'",[orderId,userId])).rows[0];
      if(!v53Order)throw new ConflictException('Certification blocked: tokenized v53 purchase required');
    }
    await this.record(test.id,Number(test.amount_cents),result,v53Order);
    return this.status(userId,orderId);
  }

  private async record(testId:string, amount:number, result:any,v53Order?:any) {
    const code = datafastResultCode(result);
    const providerId = typeof result?.id==='string' && /^[A-Za-z0-9_-]{1,200}$/.test(result.id) ? result.id : null;
    // Data 2's sample lacks merchantTransactionId. Require an independently
    // matching query result if the immediate response omits it.
    let verified = approvedDatafastCode('sandbox',2,code) && !!providerId &&
      result?.merchantTransactionId===testId && result?.paymentType==='DB' &&
      result?.currency==='USD' && result?.amount===datafastAmount(amount) && (!v53Order||v53GatewayMatches(v53Order,result));
    await this.db.transaction(async c => {
      const current=(await c.query('SELECT status FROM datafast_sandbox_recurring_tests WHERE id=$1 FOR UPDATE',[testId])).rows[0];
      if (!current || current.status==='verified') return;
      if (verified && providerId) {
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:sandbox:${providerId}`]);
        const duplicate = await c.query(`SELECT id FROM datafast_checkout_orders WHERE environment='sandbox' AND provider_payment_id=$1
          UNION ALL SELECT id FROM datafast_sandbox_recurring_tests WHERE provider_payment_id=$1 AND id<>$2`,[providerId,testId]);
        if (duplicate.rows.length) verified=false;
      }
      await c.query(`UPDATE datafast_sandbox_recurring_tests SET status=$2,result_code=COALESCE($3,result_code),
        provider_payment_id=$4,v53_response_json=COALESCE($5::jsonb,v53_response_json),updated_at=now() WHERE id=$1 AND status IN ('sending','review_required')`,
        [testId,verified?'verified':'review_required',code,verified?providerId:null,v53Order&&result?JSON.stringify(phase2Projection(result,merchantCustomerId(v53Order.user_id))):null]);
    });
  }
}
