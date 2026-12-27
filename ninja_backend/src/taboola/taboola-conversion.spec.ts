import { allowedTestCustomer, normalizePayment, paddleSubscriptionPayment, paypalFirstRegularPayment, postbackUrl, responseStatus, TABOOLA_ACCOUNT_ID, TABOOLA_EVENT, validTaboolaClick } from './taboola-conversion';
import { recordBankFirstPayment,recordDatafastFirstPayment,recordNuveiFirstPayment,TaboolaService } from './taboola.service';

const uid='11111111-1111-4111-8111-111111111111';
const paidAt='2026-12-27T00:00:00Z';
const event={account_id:TABOOLA_ACCOUNT_ID,event_name:TABOOLA_EVENT,click_id:'real-click+token/123',transaction_id:'BANK-1234',revenue:'180.5500',currency:'USD',customer_id:uid};
const candidate={payment_id:'internal-payment-uuid',transaction_id:event.transaction_id,revenue:'180.55',currency:'USD',click_id:event.click_id,paid_at:paidAt};
const paddle={id:'txn_123',status:'completed',origin:'web',subscription_id:'sub_123',billing_period:{starts_at:'2026-12-27',ends_at:'2027-01-27'},items:[{price:{id:'pri_testbase',billing_cycle:{interval:'month'}}}],details:{totals:{grand_total:'12345',balance:'0'}},currency_code:'USD'};
const paypal={id:'SALE-1',state:'completed',billing_agreement_id:'I-1',create_time:paidAt,amount:{total:'197.00',currency:'USD'}};
const paypalSub={id:'I-1',billing_info:{cycle_executions:[{tenure_type:'REGULAR',cycles_completed:1}],last_payment:{amount:{value:'197.00',currency_code:'USD'},time:paidAt}}};

function fakeClient(options:{candidate?:any; prior?:boolean; existing?:boolean; customer?:boolean; duplicate?:boolean}={}) {
 const calls:Array<{sql:string;args:any[]}>=[];
 const query=jest.fn(async(sql:string,args:any[]=[])=>{
  calls.push({sql,args});
  if(sql.startsWith('SELECT id FROM users'))return {rows:options.customer===false?[]:[{id:uid}]};
  if(sql.startsWith('UPDATE nuvei_transactions'))return {rowCount:1,rows:[]};
  if(sql.includes('AS payment_id'))return {rows:'candidate' in options?(options.candidate?[options.candidate]:[]):[candidate]};
  if(sql.startsWith('SELECT 1 FROM taboola_conversion_events'))return {rows:options.existing?[{one:1}]:[]};
  if(sql.endsWith(') AS paid'))return {rows:[{paid:!!options.prior}]};
  if(sql.includes('INSERT INTO taboola_conversion_events'))return {rowCount:options.duplicate?0:1,rows:[]};
  throw new Error('Unexpected query: '+sql);
 });
 return {client:{query} as any,calls,insert:()=>calls.find(q=>q.sql.includes('INSERT INTO taboola_conversion_events'))};
}

describe('Taboola payload / verified payment contract',()=>{
 test('exact official S2S parameters and account-local event',()=>{
  const url=postbackUrl(event)!;
  expect(url.origin+url.pathname).toBe('https://trc.taboola.com/actions-handler/log/3/s2s-action');
  expect(Object.fromEntries(url.searchParams)).toEqual({'click-id':event.click_id,name:TABOOLA_EVENT,orderid:event.transaction_id,revenue:event.revenue,currency:'USD'});
 });
 test.each([null,'click_id','TEST_fake','bad click','x?revenue=0'])('invalid click %p cannot send',click=>{
  expect(validTaboolaClick(click)).toBeNull();
  expect(postbackUrl({...event,click_id:click})).toBeNull();
 });
 test.each([0,-1,'0.0000','NaN','Infinity','1e6','12,50','1.23456',null])('invalid revenue %p cannot send',revenue=>expect(postbackUrl({...event,revenue})).toBeNull());
 test('do not default/change unsupported currency and preserve actual transaction ID',()=>{
  expect(normalizePayment('abc','99.99','EUR')).toEqual({orderid:'abc',revenue:'99.99',currency:'EUR'});
  expect(postbackUrl({...event,currency:'VND'})).toBeNull();
  expect(postbackUrl({...event,currency:null})).toBeNull();
  expect(postbackUrl({...event,transaction_id:null})).toBeNull();
  expect(postbackUrl({...event,account_id:999})).toBeNull();
  expect(postbackUrl({...event,event_name:'registration'})).toBeNull();
 });
 test('official 204, definitive 400, all other response codes ambiguous',()=>{
  expect([204,400,200,429,503].map(responseStatus)).toEqual(['sent','failed','unknown','unknown','unknown']);
  expect(allowedTestCustomer(uid)).toBe(uid);expect(allowedTestCustomer('invalid')).toBeUndefined();expect(allowedTestCustomer('')).toBeNull();
 });
 test('Paddle completed base subscription uses collected minor units, not plan price',()=>{
  expect(paddleSubscriptionPayment(paddle,new Set(['pri_testbase']))).toEqual({orderid:'txn_123',revenue:'123.45',currency:'USD'});
  expect(paddleSubscriptionPayment({...paddle,currency_code:'JPY'},new Set(['pri_testbase']))?.revenue).toBe('12345');
 });
 test.each([{status:'paid'},{origin:'subscription_update'},{origin:'subscription_charge'},{subscription_id:null},{billing_period:null},{details:{totals:{grand_total:'12345',balance:'1'}}}])('Paddle excludes nonqualifying event %p',bad=>{
  expect(paddleSubscriptionPayment({...paddle,...bad},new Set(['pri_testbase']))).toBeNull();
 });
 test('Paddle unknown/addon price excluded; free payment excluded',()=>{
  expect(paddleSubscriptionPayment(paddle,new Set())).toBeNull();
  expect(paddleSubscriptionPayment({...paddle,details:{totals:{grand_total:'0',balance:'0'}}},new Set(['pri_testbase']))).toBeNull();
 });
 test('PayPal first regular cycle only, exact actual sale amount/currency and time',()=>{
  expect(paypalFirstRegularPayment(paypal,paypalSub)).toEqual({orderid:'SALE-1',revenue:'197.00',currency:'USD'});
  expect(paypalFirstRegularPayment(paypal,{...paypalSub,billing_info:{...paypalSub.billing_info,cycle_executions:[{tenure_type:'REGULAR',cycles_completed:2}]}})).toBeNull();
  expect(paypalFirstRegularPayment({...paypal,amount:{total:'97.00',currency:'USD'}},paypalSub)).toBeNull();
  expect(paypalFirstRegularPayment({...paypal,state:'pending'},paypalSub)).toBeNull();
  expect(paypalFirstRegularPayment({...paypal,create_time:'2026-12-26T00:00:00Z'},paypalSub)).toBeNull();
 });
});

describe('Payment claim boundary (mocked PostgreSQL; actual SQL requires integration test)',()=>{
 test('bank approval freezes actual bank reference and revenue; internal UUID stays separate',async()=>{
  const f=fakeClient();expect(await recordBankFirstPayment(f.client,uid,'internal-payment-uuid')).toBe(true);
  expect(f.insert()?.args).toEqual([uid,TABOOLA_EVENT,candidate.payment_id,candidate.click_id,'pending','ecuador_bank',candidate.transaction_id,'180.55','USD',TABOOLA_ACCOUNT_ID,null,paidAt]);
  expect(f.calls[0].sql).toContain('FOR UPDATE');
  expect(f.calls[1].sql).toContain("b.status='verified'");
  expect(f.calls[1].sql).toContain("b.offer_type='regular'");
 });
 test('unverified/unlinked or rejected candidate is not inserted',async()=>{
  const f=fakeClient({candidate:null});expect(await recordBankFirstPayment(f.client,uid,'bad')).toBe(false);expect(f.insert()).toBeUndefined();
 });
 test('no click still locks first payment as skipped (not a later renewal)',async()=>{
  const f=fakeClient({candidate:{...candidate,click_id:null}});await recordBankFirstPayment(f.client,uid,'first');expect(f.insert()?.args.slice(3,5)).toEqual([null,'skipped']);
 });
 test('prior paid history including other gateway blocks acquisition',async()=>{
  const f=fakeClient({prior:true});expect(await recordDatafastFirstPayment(f.client,uid,'order')).toBe(false);expect(f.insert()).toBeUndefined();
  const sql=f.calls.find(q=>q.sql.endsWith(') AS paid'))!.sql;
  expect(sql).toContain('nuvei_transactions');expect(sql).toContain('cortexa_ec_bank_transfers');expect(sql).toContain('payments p');expect(sql).toContain('webhook_events');
 });
 test('existing customer and duplicate provider transaction do not create another event',async()=>{
  const a=fakeClient({existing:true});expect(await recordBankFirstPayment(a.client,uid,'renewal')).toBe(false);expect(a.insert()).toBeUndefined();
  const b=fakeClient({duplicate:true});expect(await recordBankFirstPayment(b.client,uid,'same-reference')).toBe(false);expect(b.insert()?.sql).toContain('ON CONFLICT DO NOTHING');
 });
 test('Datafast production-only exact verified amount and gateway transaction ID',async()=>{
  const f=fakeClient({candidate:{...candidate,transaction_id:'DATAFAST-PAID-ID'}});
  expect(await recordDatafastFirstPayment(f.client,uid,'order')).toBe(true);
  expect(f.insert()?.args[6]).toBe('DATAFAST-PAID-ID');
  expect(f.calls[1].sql).toContain("o.environment='production'");
  expect(f.calls[1].sql).toContain('o.e2e_run_id IS NULL');
  expect(f.calls[1].sql).toContain("p.status='succeeded'");
 });
 test('Nuvei sandbox cannot claim or mark',async()=>{
  const f=fakeClient();expect(await recordNuveiFirstPayment(f.client,uid,'sub','tx','activation','staging',157)).toBe(false);expect(f.calls.length).toBe(0);
 });
 test('Nuvei candidate requires success status/detail and verified exact amount; not a trial setup charge',async()=>{
  const f=fakeClient();expect(await recordNuveiFirstPayment(f.client,uid,'sub','tx','activation','production','180.55')).toBe(true);
  const sql=f.calls.find(q=>q.sql.includes('AS payment_id'))!.sql;
  expect(sql).toContain("n.status='success'");expect(sql).toContain('n.status_detail=3');expect(sql).toContain('n.amount=$5::numeric');expect(sql).toContain("s.plan_key IN ('solo-paid','ecommerce')");
 });
});

describe('Delivery worker (mocked fetch, no network or real payment)',()=>{
 const saved={...process.env};const realFetch=global.fetch;
 afterEach(()=>{process.env={...saved};global.fetch=realFetch;});
 function worker(opts:{http?:number;transport?:boolean;invalid?:boolean;none?:boolean}={}){
  process.env.TABOOLA_S2S_ENABLED='true';process.env.DATAFAST_E2E_ENABLED='false';delete process.env.TABOOLA_TEST_CUSTOMER_ID;
  let claimed=false;
  const query=jest.fn(async(_sql:string,_params?:any[])=>({rows:[]}));
  const transaction=jest.fn(async(fn:any)=>fn({query:async()=>{if(claimed||opts.none)return {rows:[]};claimed=true;return {rows:[{...event,...(opts.invalid?{transaction_id:null}:{})}]};}}));
  const fetch=jest.fn(async(_url:URL,_options?:any)=>{if(opts.transport)throw new Error('timeout');return {status:opts.http??204,body:null};});
  global.fetch=fetch as any;
  return {service:new TaboolaService({query,transaction} as any),fetch,query,transaction};
 }
 test('one delivery with exact postback even if two ticks run; HTTP 204 marks sent',async()=>{
  const w=worker();await Promise.all([w.service.deliver(),w.service.deliver()]);await w.service.deliver();
  expect(w.fetch).toHaveBeenCalledTimes(1);
  expect(new URL(String(w.fetch.mock.calls[0][0])).searchParams.get('orderid')).toBe(event.transaction_id);
  expect(w.query.mock.calls.some((c:any)=>c[1]?.[2]==='sent'&&c[1]?.[3]==='HTTP 204')).toBe(true);
 });
 test.each([{http:400,status:'failed'},{http:500,status:'unknown'},{http:200,status:'unknown'},{transport:true,status:'unknown'},{invalid:true,status:'skipped'}])('does not auto-retry %p',async(opts)=>{
  const w=worker(opts);await w.service.deliver();await w.service.deliver();
  expect(w.fetch).toHaveBeenCalledTimes('invalid' in opts && opts.invalid?0:1);
  expect(w.query.mock.calls.some((c:any)=>c[1]?.[2]===opts.status)).toBe(true);
 });
 test('disabled, certification mode and invalid test customer never send',async()=>{
  const w=worker();process.env.TABOOLA_S2S_ENABLED='false';await w.service.deliver();
  process.env.TABOOLA_S2S_ENABLED='true';process.env.DATAFAST_E2E_ENABLED='true';await w.service.deliver();
  process.env.DATAFAST_E2E_ENABLED='false';process.env.TABOOLA_TEST_CUSTOMER_ID='broken';await w.service.deliver();
  expect(w.fetch).not.toHaveBeenCalled();expect(w.transaction).not.toHaveBeenCalled();
 });
});
