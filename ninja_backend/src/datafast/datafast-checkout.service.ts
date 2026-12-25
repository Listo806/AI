import { v54Offer, v54ScanEnabled, v54Brands, v54TestQuote } from './datafast-v54.guard';
import { requireE2eRun, requireFreshE2eAccount } from './datafast-e2e-guard';
import { v53User, v53Next, v53Quote } from './datafast-v53.guard';
import { certificationExportEnabled, requirePhase2Certification } from './datafast-phase2-evidence';
import { e2eEnabled, quoteE2e } from './datafast-e2e-guard';
import { phase2Fields } from './datafast-phase2.util';
import { BadRequestException, ConflictException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { DatabaseService } from '../database/database.service';
import { DatafastConfigService } from './datafast-config.service';
import { DatafastClientService } from './datafast-client.service';
import { datafastAmount, datafastTaxFields } from './datafast-tax.util';

// Certification-only Phase 1. No subscription activation or production charges.
@Injectable()
export class DatafastCheckoutService {
  constructor(private db: DatabaseService, private config: DatafastConfigService, private gateway: DatafastClientService) {}
  productionAvailable(userId: string) { return !e2eEnabled() && this.config.enabled && process.env.DATAFAST_ENV === 'production' && process.env.DATAFAST_PRODUCTION_APPROVED === 'true' && process.env.DATAFAST_PRODUCTION_CHECKOUT_ENABLED === 'true' && process.env.DATAFAST_ACTIVATION_ENABLED === 'true' && process.env.DATAFAST_PHASE2_ENABLED === 'true' && (process.env.DATAFAST_PRODUCTION_TEST_USER_IDS || '').split(',').map(v=>v.trim()).includes(userId); }
  available(userId: string) { return this.productionAvailable(userId) || (process.env.DATAFAST_PHASE1_TEST_USER_IDS || '').split(',').map(v => v.trim()).includes(userId) && this.config.enabled && process.env.DATAFAST_ENV === 'sandbox' && process.env.DATAFAST_PHASE1_ENABLED === 'true'; }
  async quote(userId:string,plan:string,period:string) {
    if(!this.productionAvailable(userId)||!['solo','business','scale'].includes(plan)||!['monthly','annual'].includes(period)) throw new ServiceUnavailableException('Quote unavailable');
    const id=process.env[`DATAFAST_PLAN_${plan.toUpperCase()}_ID`];
    if(!id||! /^[0-9a-f-]{36}$/i.test(id)) throw new ServiceUnavailableException('Plan mapping unavailable');
    const q=(await this.db.query("SELECT price,annual_price FROM subscription_plans WHERE id=$1 AND is_active=true AND deleted_at IS NULL AND plan_category='agentic_crm' AND plan_kind='base'",[id])).rows[0];
    const raw=String(period==='annual'?q?.annual_price:q?.price), rate=process.env.DATAFAST_PRODUCTION_VAT_BPS;
    const net=Math.round(Number(raw)*100);
    if(!/^\d+(\.\d{1,2})?$/.test(raw)||!rate||!/^\d{1,5}$/.test(rate)||Number(rate)>10000||!Number.isSafeInteger(net)||net<=0||net>100000000) throw new ServiceUnavailableException('Quote unavailable');
    const vat=Math.round(net*Number(rate)/10000);
    return {amountCents:net+vat,netCents:net,vatCents:vat,currency:'USD'};
  }
  async v54Quote(userId:string,plan:string,billing:string) {
    const displayAmountCents=v54Offer(plan,billing);
    if(process.env.DATAFAST_V54_ENABLED!=='true') throw new ServiceUnavailableException('v54 card checkout unavailable');
    if(this.productionAvailable(userId)) {
      if(process.env.DATAFAST_V54_SCAN_ENABLED==='true'||v53User(userId)||certificationExportEnabled()) throw new ServiceUnavailableException('v54 production unavailable');
      this.config.requireCheckout();
      const q=await this.quote(userId,plan,billing);
      if(q.amountCents!==displayAmountCents) throw new ServiceUnavailableException('v54 price or tax requires review');
      return {...q,displayAmountCents,mode:'production',brands:v54Brands(true)};
    }
    if(!v54ScanEnabled(userId)) throw new ServiceUnavailableException('v54 card checkout unavailable');
    this.config.requireCheckout();
    await requireE2eRun(this.db);
    const {cents,tax}=v54TestQuote();
    return {mode:'sandbox',displayAmountCents,amountCents:cents,netCents:tax.zeroRatedCents+tax.taxableCents,vatCents:tax.vatCents,currency:'USD',brands:v54Brands(false)};
  }
  async createV54(userId:string,input:any,ip:string) {
    const q=await this.v54Quote(userId,input?.planKey,input?.billing);
    if(input?.source!=='direct-paid'||input?.consent!==true||input?.acceptedAmountCents!==q.amountCents||
       input?.mode!==q.mode||input?.v53Case!==undefined||input?.saveCard||input?.savedMethodId)
      throw new BadRequestException('Invalid v54 checkout consent or quote');
    // Server-only mode; the original checkout endpoint cannot request it.
    return this.create(userId,input,ip,q.mode);
  }
  // Read-only screenshot review of the SAME current Sandbox checkout. Never
  // creates a gateway checkout, clears a marker, updates an order or allows live review.
  async reviewV54(userId:string,id:string,billing:string) {
    if(!v54ScanEnabled(userId)) throw new ServiceUnavailableException('v54 scan unavailable');
    await this.v54Quote(userId,'solo',billing);
    const cfg=this.config.requireCheckout();
    if(cfg.env!=='sandbox'||cfg.phase!==2)throw new ServiceUnavailableException('v54 scan unavailable');
    const load=async()=> (await this.db.query(`SELECT id,checkout_id,created_at,amount_cents,merchant_transaction_id
      FROM datafast_checkout_orders
      WHERE id=$1 AND user_id=$2 AND environment='sandbox' AND v54_scan IS TRUE
        AND certification_phase=2 AND status='pending' AND plan_key='solo' AND billing_period=$3
        AND amount_cents=312 AND provider_payment_id IS NULL AND authorization_code IS NULL
        AND provider_reference IS NULL AND subscription_id IS NULL AND e2e_run_id IS NULL
        AND v53_case IS NULL AND registration_consent IS FALSE`,[id,userId,billing])).rows[0];
    const invalid=()=>new ConflictException('Existing test checkout cannot be reopened; verify status');
    const ttl=(r:any)=>Math.floor((new Date(r?.created_at).getTime()+1800000-Date.now())/1000);
    const row=await load();
    if(!row||!Number.isFinite(ttl(row))||ttl(row)<=0||ttl(row)>1800||row.merchant_transaction_id!==id||
      typeof row.checkout_id!=='string'||!/^[A-Za-z0-9._-]{1,200}$/.test(row.checkout_id)||['.','..'].includes(row.checkout_id))throw invalid();
    // GET status only. Pending is NOT proof of an unpaid/failed transaction.
    // If gateway indicates a payment ID, authorization, or any non-pending
    // state, do not return the widget even in screenshot-only mode.
    let r:any;
    try{r=await this.gateway.checkoutStatus(row.checkout_id);}catch{throw invalid();}
    if(r?.result?.code!=='000.200.000'||(r.id&&r.id!==row.checkout_id)||
       (r.merchantTransactionId&&r.merchantTransactionId!==id)||r.paymentType||
       r.resultDetails?.AuthCode||r.resultDetails?.Authcode||r.resultDetails?.ReferenceNbr||r.resultDetails?.ReferenceNo)throw invalid();
    const latest=await load(),remaining=ttl(latest);
    if(!latest||latest.checkout_id!==row.checkout_id||!Number.isFinite(remaining)||remaining<=0||remaining>1800)throw invalid();
    return {id,checkoutId:row.checkout_id,environment:'sandbox',phase:2,saveCard:false,amount:'3.12',currency:'USD',
      brands:v54Brands(false),widgetUrl:`${cfg.baseUrl}/v1/paymentWidgets.js?checkoutId=${encodeURIComponent(row.checkout_id)}`,
      additionalValidationsUrl:'https://www.datafast.com.ec/js/dfAdditionalValidations1.js',checkoutExpiresInSeconds:remaining,reviewOnly:true};
  }
  async certificationNext(userId:string) {
    if(!this.available(userId)||!v53User(userId)) throw new ServiceUnavailableException('Certification blocked: v53 account not enabled');
    return this.db.transaction(async c=>{
      const {next,last}=await v53Next(c,userId,this.config.requireCheckout());
      return {next,amountCents:next?v53Quote(next).cents:null,last};
    });
  }
  async create(userId: string, input: any, ip: string, v54Mode?: string) {
    if (!this.available(userId)) throw new ServiceUnavailableException('Datafast certification checkout disabled');

    const cfg = this.config.requireCheckout();
    if (certificationExportEnabled()) requirePhase2Certification(cfg);
    const phase2 = cfg.phase === 2;
    const v54Scan=v54Mode==='sandbox';
    if(v54Scan&&(!v54ScanEnabled(userId)||cfg.env!=='sandbox'||!phase2))throw new ServiceUnavailableException('v54 scan unavailable');
    if(v54Mode==='production'&&cfg.env!=='production')throw new ServiceUnavailableException('v54 production unavailable');
    const v53=v53User(userId);
    const production = cfg.env === 'production';
    if (production && !this.productionAvailable(userId)) throw new ServiceUnavailableException('Production unavailable');
    if (input?.consent !== true) throw new BadRequestException('Consent required');
    const plan = input?.planKey;
    const period = input?.billing;
    if (!['solo','business','scale'].includes(plan) || !['monthly','annual'].includes(period) || input?.source === 'trial') throw new BadRequestException('Unsupported subscription');
    // Explicit certification quote, not a live subscription price. No tax assumptions.
    const brands = (process.env[production?'DATAFAST_PRODUCTION_BRANDS':'DATAFAST_SANDBOX_BRANDS'] || '').split(' ').filter(Boolean);
    if (!brands.length || brands.some(b => !['VISA','MASTER','AMEX','DINERS','DISCOVER'].includes(b))) throw new ServiceUnavailableException('Card brands not configured');
    if (certificationExportEnabled() && brands.join(' ')!=='VISA') throw new ServiceUnavailableException('Certification blocked: configure VISA only for supplied test card');
    const tokenEnabled = !v54Mode && !production && phase2 && process.env.DATAFAST_TOKENIZATION_ENABLED === 'true';
    const save = tokenEnabled && input?.saveCard === true && !input?.savedMethodId;
    if (input?.savedMethodId && (!tokenEnabled || !/^[0-9a-f-]{36}$/i.test(input.savedMethodId))) throw new BadRequestException('Invalid saved method');
    const id = randomUUID();
    const row = await this.db.transaction(async client => {
      const u = await client.query('SELECT id,email,taboola_click_id,team_id FROM users WHERE id=$1 AND deleted_at IS NULL FOR UPDATE',[userId]);
      if (!u.rows.length) throw new BadRequestException('Customer unavailable');
      let cents: number, tax: {zeroRatedCents:number;taxableCents:number;vatCents:number};
      let teamId=null, planId=null, seats=null, e2eRun=null;
      let scenario:string|null=null;
      if(v54Scan) {
        await requireE2eRun(client);
        // Dedicated, fresh owner only; never reuse a v53/E2E account.
        const a=(await client.query(`SELECT u.id FROM users u JOIN teams t ON t.id=u.team_id AND t.owner_id=u.id
          WHERE u.id=$1 AND u.is_active=true AND u.deleted_at IS NULL AND u.payment_confirmed_at IS NULL
          AND u.role IN ('user','owner')
          AND NOT EXISTS(SELECT 1 FROM datafast_v53_accounts a WHERE a.user_id=u.id)
          AND NOT EXISTS(SELECT 1 FROM datafast_e2e_accounts a WHERE a.user_id=u.id)
          AND NOT EXISTS(SELECT 1 FROM internal_user_access a WHERE a.user_id=u.id AND a.status='active')
          FOR UPDATE OF u,t`,[userId])).rows[0];
        if(!a)throw new BadRequestException('v54 dedicated scan account required');
        await requireFreshE2eAccount(client,userId,u.rows[0].team_id);
        const q=v54TestQuote();cents=q.cents;tax=q.tax;
        if(input?.acceptedAmountCents!==cents)throw new ConflictException('Price changed; confirm the server quote');
      } else if (production) {
        const team=(await client.query('SELECT id FROM teams WHERE id=$1 AND owner_id=$2 FOR UPDATE',[u.rows[0].team_id,userId])).rows[0];
        if(!team) throw new ConflictException('Team owner required');
        if((await client.query("SELECT id FROM subscriptions WHERE team_id=$1 AND status IN ('active','trialing','past_due','unpaid','incomplete')",[team.id])).rows.length) throw new ConflictException('Existing subscription requires review');
        if((await client.query("SELECT id FROM cortexa_ec_bank_transfers WHERE user_id=$1 AND status IN ('awaiting_transfer','pending_review') AND offer_type IN ('regular','trial')",[userId])).rows.length) throw new ConflictException('Resolve bank checkout first');
        const configuredId=process.env[`DATAFAST_PLAN_${plan.toUpperCase()}_ID`];
        if(!configuredId || !/^[0-9a-f-]{36}$/i.test(configuredId)) throw new ServiceUnavailableException('Plan mapping unavailable');
        const q=(await client.query("SELECT id,seat_limit,price,annual_price FROM subscription_plans WHERE id=$1 AND is_active=true AND deleted_at IS NULL AND plan_category='agentic_crm' AND plan_kind='base'",[configuredId])).rows[0];
        if(!q) throw new ServiceUnavailableException('Plan unavailable');
        const raw=String(period==='annual'?q.annual_price:q.price);
        if(!/^\d+(\.\d{1,2})?$/.test(raw)) throw new ServiceUnavailableException('Price unavailable');
        const net=Math.round(Number(raw)*100);
        const rate=process.env.DATAFAST_PRODUCTION_VAT_BPS;
        if(!rate || !/^\d{1,5}$/.test(rate) || Number(rate)>10000 || !Number.isSafeInteger(net) || net<=0 || net>100000000) throw new ServiceUnavailableException('Approved tax or price unavailable');
        const vat=Math.round(net*Number(rate)/10000);
        tax={zeroRatedCents:Number(rate)===0?net:0,taxableCents:Number(rate)===0?0:net,vatCents:vat}; cents=net+vat;
        teamId=team.id;planId=q.id;seats=Number(q.seat_limit);
        if(!Number.isSafeInteger(seats)||seats<=0) throw new ServiceUnavailableException('Invalid seat limit');
        if(v54Mode==='production'&&(cents!==v54Offer(plan,period)||seats!==1))throw new ServiceUnavailableException('v54 price or seat limit requires review');
        if(input?.acceptedAmountCents!==cents) throw new ConflictException('Price changed; confirm the server quote');
      } else {
        cents=Number(process.env.DATAFAST_PHASE1_AMOUNT_CENTS);
        tax={zeroRatedCents:Number(process.env.DATAFAST_PHASE1_BASE0_CENTS),taxableCents:Number(process.env.DATAFAST_PHASE1_BASEIMP_CENTS),vatCents:Number(process.env.DATAFAST_PHASE1_VAT_CENTS)};
        if(!['AMOUNT','BASE0','BASEIMP','VAT'].every(k=>/^\d+$/.test(process.env[`DATAFAST_PHASE1_${k}_CENTS`]||''))||cents>5000) throw new ServiceUnavailableException('Certification quote not configured');
      }
      if(v53&&!v54Scan) {
        const {a,next}=await v53Next(client,userId,cfg);
        if(!next || input?.v53Case!==next) throw new ConflictException('Certification blocked: v53 case unavailable');
        if(input?.savedMethodId||save!==(next==='tokenized')) throw new BadRequestException('Certification blocked: v53 registration consent mismatch');
        const q=v53Quote(next); cents=q.cents; tax=q.tax;
        scenario=next;teamId=a.team_id;e2eRun=a.run;
        // Do not bind a live plan or subscription; these are certificate-only transactions.
      } else if(input?.v53Case!==undefined) {
        throw new BadRequestException('Certification blocked: v53 case not enabled');
      } else if (!v54Scan && !production && e2eEnabled()) {
        const bound=await quoteE2e(client,userId,u.rows[0].team_id,plan);
        teamId=bound.teamId;planId=bound.planId;seats=bound.seats;e2eRun=bound.run;
      }
      // The supplied Visa approval scenario excludes these totals. Decline scenarios
      // remain separately testable with certification export disabled.
      if (certificationExportEnabled() && scenario!=='decline' && [200,300,400,500,5000].includes(cents)) throw new ServiceUnavailableException('Certification blocked: amount excluded by Datafast for approval');
      let fields:ReturnType<typeof datafastTaxFields>;
      try { fields=datafastTaxFields(cents,tax); }
      catch(error) {
        if(certificationExportEnabled()) throw new ServiceUnavailableException('Certification blocked: invalid test tax breakdown');
        throw error;
      }
      const extra = phase2 ? phase2Fields(input,userId,u.rows[0].email,ip,plan,period,tax.zeroRatedCents+tax.taxableCents) : {};
      const existing = await client.query("SELECT id FROM datafast_checkout_orders WHERE user_id=$1 AND environment=$2 AND status IN ('created','pending','review_required','verified') AND (environment='production' OR status<>'verified') AND (v53_validation_closed_at IS NULL OR e2e_run_id IS DISTINCT FROM $3::uuid) LIMIT 1",[userId,cfg.env,v53?e2eRun:null]);
      if(existing.rows.length) throw new ConflictException('Existing checkout requires reconciliation');
      const method=input?.savedMethodId?(await client.query("SELECT registration_id FROM datafast_registrations WHERE id=$1 AND user_id=$2 AND environment='sandbox' AND disabled_at IS NULL AND revoked_at IS NULL",[input.savedMethodId,userId])).rows[0]:null;
      if(input?.savedMethodId&&!method) throw new BadRequestException('Saved method unavailable');
      const order=(await client.query(`INSERT INTO datafast_checkout_orders(id,user_id,environment,merchant_transaction_id,plan_key,billing_period,amount_cents,zero_rated_cents,taxable_cents,vat_cents,taboola_click_id,registration_consent,quoted_team_id,quoted_plan_id,quoted_seat_limit,certification_phase,e2e_run_id,v53_case${v54Scan?",v54_scan":""}) VALUES($1::uuid,$2,$3,$1::uuid::text,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17${v54Scan?",true":""}) RETURNING id`,[id,userId,cfg.env,plan,period,cents,tax.zeroRatedCents,tax.taxableCents,tax.vatCents,scenario||v54Scan?null:u.rows[0].taboola_click_id,save,teamId,planId,seats,cfg.phase,e2eRun,scenario])).rows[0];
      return {...order, registration:method?.registration_id, extra, cents, fields,scenario};
    });
    try {
      const result = await this.gateway.createCheckout({amount:datafastAmount(row.cents),currency:'USD',paymentType:'DB',merchantTransactionId:id,...(phase2?row.fields:{}),...row.extra,...(row.registration ? {"registrations[0].id":row.registration} : {})});
      const checkoutId = result.id;
      if ((result.result as {code?:string}|undefined)?.code !== '000.200.100') throw new Error('Checkout creation not confirmed');
      if (typeof checkoutId !== 'string' || !/^[A-Za-z0-9._-]{1,200}$/.test(checkoutId)) throw new Error('Invalid checkout response');
      await this.db.query("UPDATE datafast_checkout_orders SET checkout_id=$2,status='pending',updated_at=now() WHERE id=$1 AND status='created'",[row.id,checkoutId]);
      return {id,checkoutId,environment:cfg.env,...(row.scenario?{v53Case:row.scenario}:{}),saveCard:save,phase:cfg.phase,amount:datafastAmount(row.cents),currency:'USD',brands:brands.join(' '),widgetUrl:`${cfg.baseUrl}/v1/paymentWidgets.js?checkoutId=${encodeURIComponent(checkoutId)}`,additionalValidationsUrl:'https://www.datafast.com.ec/js/dfAdditionalValidations1.js',checkoutExpiresInSeconds:1800};
    } catch {
      await this.db.query("UPDATE datafast_checkout_orders SET status='review_required',updated_at=now() WHERE id=$1 AND status='created'",[id]);
      throw new ServiceUnavailableException('Checkout requires reconciliation; do not retry');
    }
  }
}
