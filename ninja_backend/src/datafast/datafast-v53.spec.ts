import { nextV53Case, v53Quote, v53GatewayMatches, v53Declined, merchantCustomerId } from './datafast-v53.guard';
import { phase2Projection } from './datafast-phase2-evidence';
import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastV53VoidService } from './datafast-v53-void.service';
import { DatafastVerificationService } from './datafast-verification.service';
import { DatafastClientService } from './datafast-client.service';
import { DatafastConfigService } from './datafast-config.service';
import { voidMatches } from './datafast-v53-void.service';

const user='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222',
  run='33333333-3333-4333-8333-333333333333',id='44444444-4444-4444-8444-444444444444',team='55555555-5555-4555-8555-555555555555';
const env={...process.env};
beforeEach(()=>{process.env={...env,DATAFAST_ENABLED:'true',DATAFAST_ENV:'sandbox',DATAFAST_PHASE1_ENABLED:'true',DATAFAST_PHASE2_ENABLED:'true',DATAFAST_E2E_ENABLED:'true',DATAFAST_CERTIFICATION_EXPORT_ENABLED:'true',
  DATAFAST_E2E_RUN_ID:run,DATAFAST_E2E_DB_NAME:'ninja_backend_db',DATAFAST_E2E_ALLOW_EXISTING_TEST_DB:'true',DATAFAST_V53_ENABLED:'true',DATAFAST_V53_TEST_USER_IDS:user,
  DATAFAST_PHASE1_TEST_USER_IDS:user,DATAFAST_PRODUCTION_APPROVED:'false',DATAFAST_PRODUCTION_CHECKOUT_ENABLED:'false',DATAFAST_ACTIVATION_ENABLED:'false',DATAFAST_RECURRING_APPROVED:'false',DATAFAST_RECURRING_ENABLED:'false',TABOOLA_S2S_ENABLED:'false',
  DATAFAST_PHASE1_AMOUNT_CENTS:'312',DATAFAST_PHASE1_BASE0_CENTS:'200',DATAFAST_PHASE1_BASEIMP_CENTS:'100',DATAFAST_PHASE1_VAT_CENTS:'12',
  DATAFAST_V53_DECLINE_BASE0_CENTS:'300',DATAFAST_V53_DECLINE_BASEIMP_CENTS:'0',DATAFAST_V53_DECLINE_VAT_CENTS:'0',
  DATAFAST_PHASE2_MERCHANT_NAME:'Cortexa Test',DATAFAST_SANDBOX_BRANDS:'VISA',DATAFAST_TOKENIZATION_ENABLED:'false',DATAFAST_SANDBOX_BASE_URL:'https://eu-test.oppwa.com',DATAFAST_SANDBOX_ENTITY_ID:'test',DATAFAST_SANDBOX_ACCESS_TOKEN:'test-token',DATAFAST_SANDBOX_MID:'mid',DATAFAST_SANDBOX_TID:'tid'};});
afterEach(()=>{process.env={...env};jest.restoreAllMocks();});
const r=(amount='3.12',code='000.100.112')=>({id:'payment-test',merchantTransactionId:id,paymentType:'DB',currency:'USD',amount,result:{code},customer:{merchantCustomerId:merchantCustomerId(user),email:'private@example.test'},customParameters:{SHOPPER_VAL_BASE0:amount==='3.00'?'3.00':'2.00',SHOPPER_VAL_BASEIMP:amount==='3.00'?'0.00':'1.00',SHOPPER_VAL_IVA:amount==='3.00'?'0.00':'0.12',secret:'x'},resultDetails:{ReferenceNbr:'261224_000012',AuthCode:'012345'},card:{number:'secret'},registrationId:'token-secret'});
test('A must complete decline before approval, B only once, C gated',()=>{
  expect(nextV53Case('A',[])).toBe('decline');
  for(const status of ['review_required','pending','created','verified','expired']) expect(nextV53Case('A',[{v53_case:'decline',status}])).toBeNull();
  expect(nextV53Case('A',[{v53_case:'decline',status:'declined'}])).toBe('approval_a');
  expect(nextV53Case('B',[])).toBe('approval_b');
  expect(nextV53Case('B',[{v53_case:'approval_b',status:'verified'}])).toBeNull();
  process.env.DATAFAST_TOKENIZATION_ENABLED='false';expect(nextV53Case('C',[])).toBeNull();
  process.env.DATAFAST_TOKENIZATION_ENABLED='true';expect(nextV53Case('C',[])).toBe('tokenized');
});
test('Server quote exact cents, tax must balance and no approval amount override',()=>{
  expect(v53Quote('decline').cents).toBe(300);expect(v53Quote('approval_a').cents).toBe(312);
  process.env.DATAFAST_V53_DECLINE_VAT_CENTS='1';expect(()=>v53Quote('decline')).toThrow();
  process.env.DATAFAST_PHASE1_AMOUNT_CENTS='300';expect(()=>v53Quote('approval_a')).toThrow();
});
test('Projection returns actual identifier and taxes only; no sensitive profile or token',()=>{
  expect(merchantCustomerId(user)).not.toBe(merchantCustomerId(other));
  const p=phase2Projection(r(),merchantCustomerId(user));
  expect(p).toMatchObject({customer:{merchantCustomerId:merchantCustomerId(user)},customParameters:{SHOPPER_VAL_BASE0:'2.00',SHOPPER_VAL_BASEIMP:'1.00',SHOPPER_VAL_IVA:'0.12'}});
  expect(JSON.stringify(p)).not.toMatch(/private@example|secret|registrationId/);
  expect(phase2Projection(r(),merchantCustomerId(other))).not.toHaveProperty('customer');
});
test('No false decline from expired, unknown, mismatch or untrusted response',()=>{
  const row={v53_case:'decline'};
  expect(v53Declined(row,'800.100.155',true,400)).toBe(true);
  for(const code of ['200.300.404','000.100.112','000.200.000'])expect(v53Declined(row,code,true,400)).toBe(false);
  expect(v53Declined(row,'800.100.155',false,400)).toBe(false);
  expect(v53Declined(row,'800.100.155',true,503)).toBe(false);
});
function fixture(scenario:string,response:any,httpStatus:number,closure:'none'|'already'|'during'='none'){
  let status=closure==='already'?'review_required':'pending',projection:any=null;
  const closed_at=closure==='already'?'2026-12-24T05:00:00Z':null;
  const row={id,user_id:user,quoted_team_id:team,e2e_run_id:run,certification_phase:2,environment:'sandbox',currency:'USD',
    merchant_transaction_id:id,checkout_id:'checkout-test',v53_case:scenario,v53_validation_closed_at:closed_at,status,amount_cents:scenario==='decline'?300:312,
    zero_rated_cents:scenario==='decline'?300:200,taxable_cents:scenario==='decline'?0:100,vat_cents:scenario==='decline'?0:12};
  const query=jest.fn(async(sql:string,params:any[]=[])=>{
    if(sql.includes('SELECT * FROM datafast_checkout_orders WHERE id='))return {rows:[{...row,status}]};
    if(sql.includes('current_database()'))return {rows:[{name:'ninja_backend_db'}]};
    if(sql.includes('FROM datafast_e2e_environment'))return {rows:[{run_id:run}]};
    if(sql.includes('FROM datafast_v53_accounts'))return {rows:[{slot:'A',team_id:team,email:'test@example.test',test_email:'test@example.test',role:'user',is_active:true}]};
    if(sql.includes('AS occupied'))return {rows:[{occupied:false}]};
    if(sql.includes('SELECT status,v53_validation_closed_at FROM datafast_checkout_orders'))return {rows:[{status:closure==='during'?'review_required':status,v53_validation_closed_at:closure==='during'?'2026-12-24T05:00:00Z':closed_at}]};
    if(sql.includes('pg_advisory_xact_lock')||sql.includes('UNION ALL'))return {rows:[]};
    if(sql.includes('UPDATE datafast_checkout_orders SET status=')){status=params[1];return {rows:[]};}
    if(sql.includes('INSERT INTO datafast_v53_evidence')){projection=JSON.parse(params[6]);return {rows:[]};}
    throw Error('Unexpected SQL '+sql);
  });
  const db={query,transaction:async(cb:any)=>cb({query})};
  const gateway={certificationCheckoutStatus:jest.fn(async()=>({response,httpStatus}))};
  const e2e={activate:jest.fn()},activation={activate:jest.fn()},checkout={available:()=>true,productionAvailable:()=>false};
  return {svc:new DatafastVerificationService(db as any,checkout as any,gateway as any,activation as any,new DatafastConfigService(),e2e as any),e2e,activation,gateway,query,projection:()=>projection};
}
test('Verified v53 never activates, replays without gateway, captures actual result',async()=>{
  const f=fixture('approval_a',r(),200);
  expect((await f.svc.verify(user,id)).status).toBe('verified');
  expect((await f.svc.verify(user,id)).status).toBe('verified');
  expect(f.gateway.certificationCheckoutStatus).toHaveBeenCalledTimes(1);
  expect(f.e2e.activate).not.toHaveBeenCalled();expect(f.activation.activate).not.toHaveBeenCalled();
  expect(f.projection().customer.merchantCustomerId).toBe(merchantCustomerId(user));
});
test('Matched decline becomes terminal and no activation; wrong identity is review',async()=>{
  const f=fixture('decline',r('3.00','800.100.155'),400);
  expect((await f.svc.verify(user,id)).status).toBe('declined');expect(f.e2e.activate).not.toHaveBeenCalled();
  const bad=fixture('decline',{...r('3.00','800.100.155'),customer:{merchantCustomerId:merchantCustomerId(other)}},400);
  expect((await bad.svc.verify(user,id)).status).toBe('review_required');
});
test('Cardholder error remains review_required and is NOT an approved decline',async()=>{
  const {amount,currency,...gatewayError}=r('3.00','100.100.400');
  const f=fixture('decline',gatewayError,200);
  expect((await f.svc.verify(user,id)).status).toBe('review_required');
  expect(f.projection()).not.toHaveProperty('amount');
  expect(f.e2e.activate).not.toHaveBeenCalled();
});
test('An explicitly reconciled validation attempt is historical, never reverified or activated',async()=>{
  const f=fixture('decline',r('3.00','100.100.400'),200,'already');
  expect(await f.svc.verify(user,id)).toMatchObject({status:'review_required',v53Case:'decline',v53ValidationClosed:true,sandbox:true,paymentConfirmed:false,sandboxVerified:false});
  expect(f.gateway.certificationCheckoutStatus).not.toHaveBeenCalled();
  expect(f.projection()).toBeNull();
  expect(f.e2e.activate).not.toHaveBeenCalled();
});
test('Verification in flight cannot overwrite reconciled historical evidence',async()=>{
  const f=fixture('decline',r('3.00','800.100.155'),400,'during');
  expect(await f.svc.verify(user,id)).toMatchObject({status:'review_required',v53ValidationClosed:true});
  expect(f.gateway.certificationCheckoutStatus).toHaveBeenCalledTimes(1);
  expect(f.projection()).toBeNull();
  expect(f.query.mock.calls.some(args=>args[0].includes('UPDATE datafast_checkout_orders SET status='))).toBe(false);
});
test('RF must match original id, amount, currency, customer, phase code',async()=>{
  const resp={...r(),paymentType:'RF',referencedId:'original'};
  expect(voidMatches(resp,'original',user,200)).toBe(true);
  expect(voidMatches({...resp,referencedId:'other'},'original',user,200)).toBe(false);
  expect(voidMatches({...resp,paymentType:'RV'},'original',user,200)).toBe(false);
  const f=jest.spyOn(global,'fetch').mockResolvedValue({status:200,json:async()=>resp} as any);
  const c=new DatafastClientService(new DatafastConfigService());
  await expect(c.sandboxVoid('original','3.12')).rejects.toThrow();
  expect(f).not.toHaveBeenCalled();
  process.env.DATAFAST_V53_VOID_APPROVED='true';
  await c.sandboxVoid('original','3.12');
  const [url,init]=f.mock.calls[0];expect(String(url)).toBe('https://eu-test.oppwa.com/v1/payments/original');expect((init?.body as URLSearchParams).get('paymentType')).toBe('RF');
  expect((init?.body as URLSearchParams).get('testMode')).toBe('EXTERNAL');
});

test('Checkout A is server-bound to $3 decline, then new UUID after verified decline',async()=>{
  let orders:any[]=[];
  const query=jest.fn(async(sql:string,params:any[]=[])=>{
    if(sql.includes('SELECT id,email,taboola_click_id'))return {rows:[{id:user,email:'test@example.test',team_id:team}]};
    if(sql.includes('current_database()'))return {rows:[{name:'ninja_backend_db'}]};
    if(sql.includes('FROM datafast_e2e_environment'))return {rows:[{run_id:run}]};
    if(sql.includes('FROM datafast_v53_accounts'))return {rows:[{slot:'A',team_id:team,email:'test@example.test',test_email:'test@example.test',role:'user',is_active:true}]};
    if(sql.includes('AS occupied'))return {rows:[{occupied:false}]};
    if(sql.includes('SELECT id,v53_case,status')){expect(sql).toContain('v53_validation_closed_at IS NULL');return {rows:orders.filter(o=>!o.v53_validation_closed_at)};}
    if(sql.includes('SELECT id FROM datafast_checkout_orders WHERE user_id')){expect(sql).toContain('e2e_run_id IS DISTINCT FROM $3::uuid');expect(params[2]).toBe(run);return {rows:orders.filter(x=>['pending','review_required'].includes(x.status)&&!x.v53_validation_closed_at)};}
    if(sql.includes('INSERT INTO datafast_checkout_orders')){const o={id:params[0],v53_case:params[16],status:'pending'};orders.push(o);expect(params[9]).toBeNull();expect(params[12]).toBeNull();return {rows:[o]};}
    if(sql.includes('UPDATE datafast_checkout_orders SET checkout_id'))return {rows:[]};
    throw Error('Unexpected SQL '+sql);
  });
  const db={query,transaction:async(cb:any)=>cb({query})};
  const gateway={createCheckout:jest.fn(async(_fields:Record<string,string>)=>({id:'checkout-test',result:{code:'000.200.100'}}))};
  const svc=new DatafastCheckoutService(db as any,new DatafastConfigService(),gateway as any);
  const input={consent:true,planKey:'solo',billing:'monthly',payer:{givenName:'Test',middleName:'Test',surname:'Test',documentType:'IDCARD',documentId:'TEST000001',phone:'0000000000',billingStreet:'Test Street',shippingStreet:'Test Street',billingCountry:'EC',shippingCountry:'EC'}};
  await expect(svc.create(user,{...input,v53Case:'approval_a'},'192.0.2.1')).rejects.toThrow();
  const first=await svc.create(user,{...input,v53Case:'decline'},'192.0.2.1');
  expect(first.amount).toBe('3.00');expect(first.v53Case).toBe('decline');
  orders[0].status='review_required';
  await expect(svc.create(user,{...input,v53Case:'decline'},'192.0.2.1')).rejects.toThrow();
  await expect(svc.create(user,{...input,v53Case:'approval_a'},'192.0.2.1')).rejects.toThrow();
  // Simulate the independently reconciled original error; constraints/operator
  // checks are exercised separately with an embedded PostgreSQL fixture.
  orders[0].v53_validation_closed_at='2026-12-24T05:00:00Z';
  await expect(svc.create(user,{...input,v53Case:'approval_a'},'192.0.2.1')).rejects.toThrow();
  const decline=await svc.create(user,{...input,v53Case:'decline'},'192.0.2.1');
  expect(decline.amount).toBe('3.00');expect(decline.id).not.toBe(first.id);
  await expect(svc.create(user,{...input,v53Case:'decline'},'192.0.2.1')).rejects.toThrow();
  await expect(svc.create(user,{...input,v53Case:'approval_a'},'192.0.2.1')).rejects.toThrow();
  orders[1].status='declined';
  const approval=await svc.create(user,{...input,v53Case:'approval_a'},'192.0.2.1');
  expect(approval.amount).toBe('3.12');expect(approval.id).not.toBe(decline.id);
  expect(gateway.createCheckout).toHaveBeenCalledTimes(3);
  expect(gateway.createCheckout.mock.calls.map((args:any)=>args[0].merchantTransactionId)).toEqual([first.id,decline.id,approval.id]);
});
test('Void claim is idempotent even if gateway times out; no second RF',async()=>{
  process.env.DATAFAST_V53_VOID_APPROVED='true';
  let saved:any=null;
  const query=jest.fn(async(sql:string,params:any[]=[])=>{
    if(sql.includes('current_database()'))return {rows:[{name:'ninja_backend_db'}]};
    if(sql.includes('FROM datafast_e2e_environment'))return {rows:[{run_id:run}]};
    if(sql.startsWith('SELECT 1 FROM internal_user_access'))return {rows:[{}]};
    if(sql.includes('FROM datafast_v53_accounts'))return {rows:[{slot:'B',team_id:team,email:'test@example.test',test_email:'test@example.test',role:'user',is_active:true}]};
    if(sql.includes('AS occupied'))return {rows:[{occupied:false}]};
    if(sql.includes('SELECT o.* FROM datafast_checkout_orders'))return {rows:[{provider_payment_id:'original'}]};
    if(sql.includes('SELECT id,status,response_json,http_status FROM datafast_v53_voids'))return {rows:saved?[saved]:[]};
    if(sql.includes('INSERT INTO datafast_v53_voids')){saved={id,status:'sending'};return {rows:[saved]};}
    if(sql.includes('UPDATE datafast_v53_voids')){saved={id,status:params[1],response_json:params[2]};return {rows:[saved]};}
    throw Error('Unexpected SQL '+sql);
  });
  const gateway={sandboxVoid:jest.fn(async()=>{throw Error('timeout');})};
  const db={query,transaction:async(cb:any)=>cb({query})};
  const svc=new DatafastV53VoidService(db as any,new DatafastConfigService(),gateway as any);
  const input={consent:true,acceptedAmountCents:312,reason:'Certification test'};
  expect((await svc.run(other,user,id,input)).status).toBe('review_required');
  expect((await svc.run(other,user,id,input)).status).toBe('review_required');
  expect(gateway.sandboxVoid).toHaveBeenCalledTimes(1);
});
