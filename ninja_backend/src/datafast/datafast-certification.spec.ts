import { DatafastConfigService } from './datafast-config.service';
import { DatafastClientService } from './datafast-client.service';
import { approvedDatafastCode } from './datafast-result.util';
import { phase2Fields } from './datafast-phase2.util';
import { DatafastRegistrationService } from './datafast-registration.service';
import { DatafastSandboxCertificationService } from './datafast-sandbox-certification.service';
import { datafastTaxFields } from './datafast-tax.util';

const orderId='11111111-1111-4111-8111-111111111111';
const testId='22222222-2222-4222-8222-222222222222';
const payer={givenName:'Test',middleName:'Test',surname:'Payer',documentId:'12345678',phone:'1234567890',billingStreet:'Test Street',shippingStreet:'Test Street',billingCountry:'EC',shippingCountry:'EC'};
const opts={consent:true,acceptedAmountCents:112,payer};
const env = {...process.env};

beforeEach(()=>{
  process.env={...env,DATAFAST_ENABLED:'true',DATAFAST_ENV:'sandbox',DATAFAST_PHASE1_ENABLED:'true',
    DATAFAST_PHASE2_ENABLED:'true',DATAFAST_SANDBOX_BASE_URL:'https://eu-test.oppwa.com',
    DATAFAST_SANDBOX_ENTITY_ID:'checkout-test',DATAFAST_SANDBOX_ACCESS_TOKEN:'checkout-fake',
    DATAFAST_SANDBOX_MID:'MID-test',DATAFAST_SANDBOX_TID:'TID-test',
    DATAFAST_PHASE2_MERCHANT_NAME:'Test merchant',DATAFAST_TOKENIZATION_ENABLED:'true',
    DATAFAST_SANDBOX_RECURRING_ENABLED:'true',DATAFAST_SANDBOX_RECURRING_BASE_URL:'https://eu-test.oppwa.com',
    DATAFAST_SANDBOX_RECURRING_ENTITY_ID:'recurring-test',DATAFAST_SANDBOX_RECURRING_ACCESS_TOKEN:'recurring-fake',
    DATAFAST_SANDBOX_RECURRING_MID:'MID-recur',DATAFAST_SANDBOX_RECURRING_TID:'TID-recur',
    DATAFAST_SANDBOX_RECURRING_CHANNEL:'Recurring Test'};
});
afterEach(()=>{process.env={...env};jest.restoreAllMocks();});

describe('Dataweb guide contract',()=>{
  test.each([
    ['sandbox',1,'000.100.110',true],['sandbox',1,'000.100.112',false],
    ['sandbox',2,'000.100.112',true],['sandbox',2,'000.100.110',false],
    ['sandbox',2,'000.000.000',false],['production',2,'000.100.112',false],
    ['production',2,'000.000.000',true],['sandbox',null,'000.100.112',false],
  ] as const)('approval: %s %s %s', (e,p,c,expected)=>expect(approvedDatafastCode(e,p,c)).toBe(expected));
  test('Phase 1 does not send testMode EXTERNAL nor merchant terminal parameters',async ()=>{
    process.env.DATAFAST_PHASE2_ENABLED='false';
    const fetchMock=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,status:200,json:async()=>({id:'test',result:{code:'000.200.100'}})} as any);
    const client=new DatafastClientService(new DatafastConfigService());
    await client.createCheckout({amount:'1.12',currency:'USD',paymentType:'DB'});
    const body=fetchMock.mock.calls[0][1]?.body as URLSearchParams;
    expect(body.get('entityId')).toBe('checkout-test');
    expect(body.has('testMode')).toBe(false);
    expect(body.has('customParameters[SHOPPER_MID]')).toBe(false);
  });
  test('Phase 2 uses EXTERNAL and configured terminal',async ()=>{
    const f=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,status:200,json:async()=>({id:'test'})} as any);
    await new DatafastClientService(new DatafastConfigService()).createCheckout({amount:'1.12'});
    const b=f.mock.calls[0][1]?.body as URLSearchParams;
    expect(b.get('testMode')).toBe('EXTERNAL');expect(b.get('customParameters[SHOPPER_MID]')).toBe('MID-test');
  });
  test('Sandbox recurrence uses separate entity, encoded token URL, EXTERNAL and bearer',async ()=>{
    const f=jest.spyOn(global,'fetch').mockResolvedValue({ok:true,status:200,json:async()=>({id:'test'})} as any);
    await new DatafastClientService(new DatafastConfigService()).sandboxRecurring('test-token',{recurringType:'REPEATED'});
    const [url,init]=f.mock.calls[0]; const b=init?.body as URLSearchParams;
    expect(String(url)).toBe('https://eu-test.oppwa.com/v1/registrations/test-token/payments');
    expect(b.get('entityId')).toBe('recurring-test');expect(b.get('testMode')).toBe('EXTERNAL');
    expect((init?.headers as any).Authorization).toBe('Bearer recurring-fake');
    expect(b.get('customParameters[SHOPPER_TID]')).toBe('TID-recur');
  });
  test('Rejects production and alternate recurring hosts without HTTP',async ()=>{
    const config=new DatafastConfigService();
    process.env.DATAFAST_SANDBOX_RECURRING_BASE_URL='https://eu-prod.oppwa.com';
    expect(()=>config.requireSandboxRecurring()).toThrow();
    process.env.DATAFAST_SANDBOX_RECURRING_BASE_URL='https://eu-test.oppwa.com';
    process.env.DATAFAST_SANDBOX_RECURRING_ENTITY_ID='checkout-test';
    expect(()=>config.requireSandboxRecurring()).toThrow();
    process.env.DATAFAST_ENV='production';expect(()=>config.requireSandboxRecurring()).toThrow();
  });
  test('Document normalization and approved merchant channel',()=>{
    const x=phase2Fields({payer},'user','test@example.com','192.0.2.1','solo','monthly',100,'Recurring Test');
    expect(x['customer.identificationDocId']).toBe('0012345678');expect(x['risk.parameters[USER_DATA2]']).toBe('Recurring Test');
    expect(phase2Fields({payer:{...payer,documentType:'RUC',documentId:'1234567890123'}},'user','test@example.com','192.0.2.1','solo','monthly',100)['customer.identificationDocId']).toBe('1234567890');
    expect(()=>datafastTaxFields(112,{zeroRatedCents:0,taxableCents:100,vatCents:11})).toThrow();
  });
});

describe('Isolated Sandbox certification service',()=>{
  function fixture(response:any, throws=false) {
    let persisted:any=null;
    const queries:string[]=[];
    const query=jest.fn(async (sql:string,args:any[]=[])=>{
      queries.push(sql);
      if(sql.includes('SELECT email FROM users'))return {rows:[{email:'test@example.com'}]};
      if(sql.includes('SELECT o.*,r.id'))return {rows:[{registration_id:'registration-test',method_id:'method',amount_cents:112,zero_rated_cents:0,taxable_cents:100,vat_cents:12,plan_key:'solo',billing_period:'monthly'}]};
      if(sql.includes('INSERT INTO datafast_sandbox_recurring_tests')){persisted={id:testId,source_order_id:orderId,amount_cents:112,status:'sending',updated_at:new Date()};return {rows:[{id:testId}]};}
      if(sql.includes('SELECT status FROM datafast_sandbox_recurring_tests'))return {rows:persisted?[{status:persisted.status}]:[]};
      if(sql.includes('SELECT id FROM datafast_checkout_orders')||sql.includes('pg_advisory_xact_lock'))return {rows:[]};
      if(sql.includes('UPDATE datafast_sandbox_recurring_tests')){persisted={...persisted,status:args[1],result_code:args[2],provider_payment_id:args[3]};return {rows:[]};}
      if(sql.includes('FROM datafast_sandbox_recurring_tests WHERE source_order_id'))return {rows:persisted?[persisted]:[]};
      throw Error('Unexpected SQL');
    });
    const db={query,transaction:async(cb:any)=>cb({query})};
    const checkout={available:()=>true,productionAvailable:()=>false};
    const gateway={sandboxRecurring:jest.fn(async()=>{if(throws)throw Error('timeout');return response;}),sandboxRecurringStatus:jest.fn(async()=>({payments:[{...response,merchantTransactionId:testId}]}))};
    const svc=new DatafastSandboxCertificationService(db as any,checkout as any,new DatafastConfigService(),gateway as any);
    return {svc,gateway,queries};
  }
  const approved={id:'payment-test',result:{code:'000.100.112'},paymentType:'DB',currency:'USD',amount:'1.12',merchantTransactionId:testId};
  test('Verified sandbox only, sends required payer/tax fields and deduplicates requests',async()=>{
    const {svc,gateway,queries}=fixture(approved);
    const result=await svc.run('user',orderId,opts,'192.0.2.1');
    expect(result.status).toBe('verified');expect(result.subscriptionChanged).toBe(false);
    expect(gateway.sandboxRecurring.mock.calls[0]).toEqual(['registration-test',expect.objectContaining({recurringType:'REPEATED','risk.parameters[USER_DATA1]':'REPEATED','customer.identificationDocId':'0012345678','customParameters[SHOPPER_VAL_IVA]':'0.12'})]);
    await svc.run('user',orderId,opts,'192.0.2.1');expect(gateway.sandboxRecurring).toHaveBeenCalledTimes(1);
    expect(queries.some(q=>/\b(?:UPDATE|INSERT INTO)\s+(?:subscriptions|payments|teams)\b/i.test(q))).toBe(false);
  });
  test('Timeout sends only once and leaves review_required',async()=>{
    const {svc,gateway}=fixture(null,true);
    expect((await svc.run('user',orderId,opts,'192.0.2.1')).status).toBe('review_required');
    await svc.run('user',orderId,opts,'192.0.2.1');expect(gateway.sandboxRecurring).toHaveBeenCalledTimes(1);
  });
  test('Missing merchant transaction ID requires query evidence; reconcile never charges',async()=>{
    const {svc,gateway}=fixture({...approved,merchantTransactionId:undefined});
    expect((await svc.run('user',orderId,opts,'192.0.2.1')).status).toBe('review_required');
    expect((await svc.reconcile('user',orderId)).status).toBe('verified');
    expect(gateway.sandboxRecurring).toHaveBeenCalledTimes(1);expect(gateway.sandboxRecurringStatus).toHaveBeenCalledTimes(1);
  });
  test.each([{amount:'2.00'},{currency:'EUR'},{result:{code:'000.000.000'}},{merchantTransactionId:'other'}])('mismatch remains under review %j',async(overrides)=>{
    const {svc}=fixture({...approved,...overrides});expect((await svc.run('user',orderId,opts,'192.0.2.1')).status).toBe('review_required');
  });
  test('Requires accepted amount, consent and Phase 2 sandbox',async()=>{
    const {svc,gateway}=fixture(approved);
    await expect(svc.run('user',orderId,{...opts,acceptedAmountCents:111},'192.0.2.1')).rejects.toThrow();
    await expect(svc.run('user',orderId,{...opts,consent:false},'192.0.2.1')).rejects.toThrow();
    process.env.DATAFAST_PHASE2_ENABLED='false';
    await expect(svc.run('user',orderId,opts,'192.0.2.1')).rejects.toThrow();
    expect(gateway.sandboxRecurring).not.toHaveBeenCalled();
  });
});

describe('Phase 2 token deletion',()=>{
  function fixture(code:string, referencedId:string) {
    const query=jest.fn(async (sql:string)=>{
      if(sql.includes('SELECT * FROM datafast_registrations'))return {rows:[{registration_id:'token'}]};
      return {rows:[]};
    });
    const db={query,transaction:async(cb:any)=>cb({query})};
    const gateway={deleteRegistration:jest.fn(async()=>({referencedId,result:{code}}))};
    const svc=new DatafastRegistrationService(db as any,{available:()=>true,productionAvailable:()=>false} as any,gateway as any);
    return {svc,query,gateway};
  }
  test('Official Phase 2 sandbox deletion success, matching registration',async()=>{
    const {svc,query}=fixture('000.100.112','token');
    expect(await svc.remove('user',orderId)).toEqual({revoked:true});
    expect(query.mock.calls.some(([sql])=>sql.includes('SET revoked_at=now()'))).toBe(true);
  });
  test.each([['000.000.000','token'],['000.100.112','wrong']])('unconfirmed removal is not marked revoked: %s %s',async(code,ref)=>{
    const {svc,query}=fixture(code,ref);
    await expect(svc.remove('user',orderId)).rejects.toThrow();
    expect(query.mock.calls.some(([sql])=>sql.includes('SET revoked_at=now()'))).toBe(false);
  });
});
