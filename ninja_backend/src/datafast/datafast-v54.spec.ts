import { DatafastCheckoutService } from './datafast-checkout.service';
import { DatafastVerificationService } from './datafast-verification.service';
import { DatafastConfigService } from './datafast-config.service';
import { v54Offer,v54ScanEnabled } from './datafast-v54.guard';
const user='11111111-1111-4111-8111-111111111111', team='22222222-2222-4222-8222-222222222222',run='33333333-3333-4333-8333-333333333333';
const env={...process.env};
const payer={givenName:'Test',middleName:'Middle',surname:'Customer',documentType:'IDCARD',documentId:'1234567890',phone:'+593 999999999',billingStreet:'Test Fixture',billingCountry:'EC',shippingStreet:'Test Fixture',shippingCountry:'EC'};
beforeEach(()=>{
 process.env={...env,DATAFAST_V54_ENABLED:'true',DATAFAST_V54_SCAN_ENABLED:'true',DATAFAST_V54_SCAN_USER_IDS:user,DATAFAST_PHASE1_TEST_USER_IDS:user,
 DATAFAST_ENABLED:'true',DATAFAST_ENV:'sandbox',DATAFAST_PHASE1_ENABLED:'true',DATAFAST_PHASE2_ENABLED:'true',DATAFAST_E2E_ENABLED:'true',
 DATAFAST_E2E_DB_NAME:'ninja_backend_db',DATAFAST_E2E_ALLOW_EXISTING_TEST_DB:'true',DATAFAST_E2E_RUN_ID:run,
 DATAFAST_PRODUCTION_APPROVED:'false',DATAFAST_PRODUCTION_CHECKOUT_ENABLED:'false',DATAFAST_ACTIVATION_ENABLED:'false',DATAFAST_RECURRING_ENABLED:'false',DATAFAST_RECURRING_APPROVED:'false',TABOOLA_S2S_ENABLED:'false',
 DATAFAST_CERTIFICATION_EXPORT_ENABLED:'true',DATAFAST_SANDBOX_BASE_URL:'https://eu-test.oppwa.com',DATAFAST_SANDBOX_ENTITY_ID:'fixture',DATAFAST_SANDBOX_ACCESS_TOKEN:'fixture',DATAFAST_SANDBOX_MID:'fixture',DATAFAST_SANDBOX_TID:'fixture',DATAFAST_SANDBOX_BRANDS:'VISA',DATAFAST_PHASE2_MERCHANT_NAME:'Test Merchant',
 DATAFAST_PHASE1_AMOUNT_CENTS:'312',DATAFAST_PHASE1_BASE0_CENTS:'200',DATAFAST_PHASE1_BASEIMP_CENTS:'100',DATAFAST_PHASE1_VAT_CENTS:'12',DATAFAST_V53_ENABLED:'true',DATAFAST_V53_TEST_USER_IDS:'',DATAFAST_TOKENIZATION_ENABLED:'true'};
});
afterEach(()=>{process.env=env;});
function fixture({occupied=false,prior=false,validUser=true,price='157.00'}={}){
 let row:any;
 const query=jest.fn(async(sql:string,args:any[]=[])=>{
  if(sql.includes('current_database()'))return {rows:[{name:'ninja_backend_db'}]};
  if(sql.includes('FROM datafast_e2e_environment'))return {rows:[{run_id:run}]};
  if(sql.includes('SELECT id,email,taboola_click_id,team_id FROM users'))return {rows:[{id:user,email:'fixture@example.test',taboola_click_id:'must-not-use',team_id:team}]};
  if(sql.includes('SELECT u.id FROM users u JOIN teams'))return {rows:validUser?[{id:user}]:[]};
  if(sql.includes('AS occupied'))return {rows:[{occupied}]};
  if(sql.includes('SELECT id FROM datafast_checkout_orders WHERE user_id'))return {rows:prior?[{id:'existing'}]:[]};
  if(sql.includes('INSERT INTO datafast_checkout_orders')){
   expect(sql).toContain('v54_scan');expect(args[9]).toBeNull();expect(args[10]).toBe(false);expect(args.slice(11,14)).toEqual([null,null,null]);expect(args[15]).toBeNull();expect(args[16]).toBeNull();
   row={id:args[0],user_id:user,environment:'sandbox',checkout_id:'test_checkout',merchant_transaction_id:args[0],status:'pending',amount_cents:312,currency:'USD',certification_phase:2,v54_scan:true,e2e_run_id:null,v53_case:null};
   return {rows:[row]};
  }
  if(sql.includes('UPDATE datafast_checkout_orders SET checkout_id'))return {rows:[]};
  if(sql.includes('SELECT * FROM datafast_checkout_orders WHERE id='))return {rows:[row]};
  if(sql.includes('SELECT status,v53_validation_closed_at'))return {rows:[{status:row.status}]};
  if(sql.includes('pg_advisory_xact_lock')||sql.includes('UNION ALL'))return {rows:[]};
  if(sql.includes('UPDATE datafast_checkout_orders SET status=')){row.status=args[1];return {rows:[]};}
  if(sql.includes('SELECT price,annual_price FROM subscription_plans'))return {rows:[{price,annual_price:'804.00'}]};
  throw Error('Unexpected SQL: '+sql);
 });
 const gateway={createCheckout:jest.fn(async()=>({id:'test_checkout',result:{code:'000.200.100'}})),checkoutStatus:jest.fn(async()=>({id:'provider-test',merchantTransactionId:row.id,paymentType:'DB',currency:'USD',amount:'3.12',result:{code:'000.100.112'}}))};
 const db={query,transaction:async(cb:any)=>cb({query})};
 const config=new DatafastConfigService(),checkout=new DatafastCheckoutService(db as any,config,gateway as any);
 const e2e={activate:jest.fn()},activation={activate:jest.fn()};
 const verify=new DatafastVerificationService(db as any,checkout,gateway as any,activation as any,config,e2e as any);
 return {checkout,query,gateway,verify,e2e,activation};
}
const input={planKey:'solo',billing:'monthly',source:'direct-paid',mode:'sandbox',consent:true,acceptedAmountCents:312,payer};
test('separate price and sandbox amount; no v53, E2E activation, registration or live conversion',async()=>{
 const f=fixture(),q=await f.checkout.v54Quote(user,'solo','monthly');
 expect(q).toMatchObject({mode:'sandbox',displayAmountCents:15700,amountCents:312,brands:'VISA'});
 const created=await f.checkout.createV54(user,input,'127.0.0.1');
 expect(created).toMatchObject({environment:'sandbox',phase:2,amount:'3.12',saveCard:false});
 expect(f.gateway.createCheckout).toHaveBeenCalledWith(expect.objectContaining({amount:'3.12',paymentType:'DB',currency:'USD'}));
 const res=await f.verify.verify(user,created.id);
 expect(res).toMatchObject({sandbox:true,status:'verified',paymentConfirmed:false,sandboxVerified:true});
 expect(f.e2e.activate).not.toHaveBeenCalled(); expect(f.activation.activate).not.toHaveBeenCalled();
});
test('reject wrong user, v53 overlap, production or tracking flags',async()=>{
 const f=fixture();expect(v54ScanEnabled(user)).toBe(true);
 await expect(f.checkout.v54Quote(team,'solo','monthly')).rejects.toThrow();
 for(const key of ['DATAFAST_PRODUCTION_APPROVED','DATAFAST_ACTIVATION_ENABLED','TABOOLA_S2S_ENABLED']){
  process.env[key]='true';expect(v54ScanEnabled(user)).toBe(false);process.env[key]='false';
 }
 process.env.DATAFAST_V53_TEST_USER_IDS=user;expect(v54ScanEnabled(user)).toBe(false);
 expect(f.gateway.createCheckout).not.toHaveBeenCalled();
});
test('reject tampered price, mode, saved card, trial and previous unresolved checkout',async()=>{
 const f=fixture({prior:true});
 for(const patch of [{acceptedAmountCents:15700},{mode:'production'},{saveCard:true},{source:'trial'},{v53Case:'approval_a'},{consent:false}])
  await expect(f.checkout.createV54(user,{...input,...patch},'127.0.0.1')).rejects.toThrow();
 await expect(f.checkout.createV54(user,input,'127.0.0.1')).rejects.toThrow('Existing checkout requires reconciliation');
 expect(f.gateway.createCheckout).not.toHaveBeenCalled();
});
test('reject account already used or not a dedicated standard customer',async()=>{
 for(const f of [fixture({occupied:true}),fixture({validUser:false})]){
  await expect(f.checkout.createV54(user,input,'127.0.0.1')).rejects.toThrow();
  expect(f.gateway.createCheckout).not.toHaveBeenCalled();
 }
});
test('offer supports only Solo and preserves annual direct-paid price',()=>{
 expect(v54Offer('solo','monthly')).toBe(15700);expect(v54Offer('solo','annual')).toBe(80400);expect(()=>v54Offer('business','monthly')).toThrow();
});
test('production quote requires existing approval, no scan/export, matching DB total',async()=>{
 Object.assign(process.env,{DATAFAST_ENV:'production',DATAFAST_E2E_ENABLED:'false',DATAFAST_CERTIFICATION_EXPORT_ENABLED:'false',DATAFAST_V54_SCAN_ENABLED:'false',DATAFAST_PRODUCTION_APPROVED:'true',DATAFAST_PRODUCTION_CHECKOUT_ENABLED:'true',DATAFAST_ACTIVATION_ENABLED:'true',DATAFAST_PRODUCTION_TEST_USER_IDS:user,DATAFAST_PRODUCTION_BASE_URL:'https://eu-prod.oppwa.com',DATAFAST_PRODUCTION_ENTITY_ID:'fixture',DATAFAST_PRODUCTION_ACCESS_TOKEN:'fixture',DATAFAST_PRODUCTION_MID:'fixture',DATAFAST_PRODUCTION_TID:'fixture',DATAFAST_PRODUCTION_VAT_BPS:'0',DATAFAST_PRODUCTION_BRANDS:'VISA MASTER',DATAFAST_PLAN_SOLO_ID:team});
 const f=fixture();await expect(f.checkout.v54Quote(user,'solo','monthly')).resolves.toMatchObject({mode:'production',amountCents:15700});
 await expect(fixture({price:'127.00'}).checkout.v54Quote(user,'solo','monthly')).rejects.toThrow('v54 price or tax requires review');
 process.env.DATAFAST_PRODUCTION_VAT_BPS='1500';await expect(f.checkout.v54Quote(user,'solo','monthly')).rejects.toThrow();
 process.env.DATAFAST_PRODUCTION_APPROVED='false';await expect(f.checkout.v54Quote(user,'solo','monthly')).rejects.toThrow();
 expect(f.gateway.createCheckout).not.toHaveBeenCalled();
});

test('review reuses an eligible pending checkout, GET only, no writes or new payment',async()=>{
 const f=fixture();
 const id='44444444-4444-4444-8444-444444444444';
 const row={id,checkout_id:'prior-checkout',merchant_transaction_id:id,amount_cents:312,created_at:new Date(Date.now()-120000)};
 const base=f.query.getMockImplementation()!;
 f.query.mockImplementation(async(sql:string,args:any[]=[])=>{
   if(sql.includes('v54_scan IS TRUE')){
     expect(args).toEqual([id,user,'monthly']);
     expect(sql).toContain("status='pending'");
     expect(sql).toContain('provider_payment_id IS NULL');
     return {rows:[row]};
   }
   return base(sql,args);
 });
 f.gateway.checkoutStatus.mockResolvedValueOnce({id:'prior-checkout',result:{code:'000.200.000'}} as any);
 const result=await f.checkout.reviewV54(user,id,'monthly');
 expect(result).toMatchObject({id,checkoutId:'prior-checkout',environment:'sandbox',phase:2,saveCard:false,reviewOnly:true,amount:'3.12'});
 expect(result.checkoutExpiresInSeconds).toBeGreaterThan(0);
 expect(result.checkoutExpiresInSeconds).toBeLessThanOrEqual(1680);
 expect(f.gateway.checkoutStatus).toHaveBeenCalledTimes(1);
 expect(f.gateway.createCheckout).not.toHaveBeenCalled();
 expect(f.query.mock.calls.every(([sql])=>!/(INSERT|UPDATE|DELETE)\s/i.test(sql))).toBe(true);
});
test('review rejects unauthorized users, missing or expired orders, ambiguous provider state, and changed order',async()=>{
 const id='44444444-4444-4444-8444-444444444444';
 const row={id,checkout_id:'prior-checkout',merchant_transaction_id:id,amount_cents:312,created_at:new Date(Date.now()-120000)};
 for(const mode of ['wrongUser','missing','expired','approved','paymentId','authorization','changed']){
   const f=fixture();let reads=0;
   const base=f.query.getMockImplementation()!;
   f.query.mockImplementation(async(sql:string,args:any[]=[])=>{
     if(sql.includes('v54_scan IS TRUE')){
       reads++;
       return {rows:mode==='missing'||(mode==='changed'&&reads>1)?[]:[{...row,created_at:mode==='expired'?new Date(Date.now()-1801000):row.created_at}]};
     }
     return base(sql,args);
   });
   f.gateway.checkoutStatus.mockResolvedValueOnce({id:mode==='paymentId'?'unexpected-payment':'prior-checkout',result:{code:mode==='approved'?'000.100.112':'000.200.000'},...(mode==='authorization'?{resultDetails:{AuthCode:'fixture'}}:{})} as any);
   await expect(f.checkout.reviewV54(mode==='wrongUser'?team:user,id,'monthly')).rejects.toThrow();
   if(['wrongUser','missing','expired'].includes(mode))expect(f.gateway.checkoutStatus).not.toHaveBeenCalled();
   expect(f.gateway.createCheckout).not.toHaveBeenCalled();
 }
});
