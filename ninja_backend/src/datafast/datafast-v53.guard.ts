import { ConflictException, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { requireE2eRun, requireFreshE2eAccount } from './datafast-e2e-guard';
import { requirePhase2Certification } from './datafast-phase2-evidence';
import { datafastAmount, datafastTaxFields } from './datafast-tax.util';
import { createHash } from 'crypto';

export const v53Enabled=()=>process.env.DATAFAST_V53_ENABLED==='true';
export const v53User=(id:string)=>v53Enabled()&&(process.env.DATAFAST_V53_TEST_USER_IDS||'').split(',').map(x=>x.trim()).includes(id);
export const merchantCustomerId=(id:string)=>createHash('sha256').update(id).digest('hex').slice(0,16);
export type V53Case='decline'|'approval_a'|'approval_b'|'tokenized';

export async function requireV53Account(c:PoolClient,userId:string,cfg:{env:string;phase:number},expectedRun?:string) {
  requirePhase2Certification(cfg);
  if(!v53User(userId)) throw new ForbiddenException('Certification blocked: v53 account not enabled');
  const run=await requireE2eRun(c);
  if(expectedRun&&run!==expectedRun) throw new ForbiddenException('Certification blocked: v53 run mismatch');
  const a=(await c.query(`SELECT a.slot,a.team_id,a.test_email,u.email,u.is_active,u.payment_confirmed_at,u.role
    FROM datafast_v53_accounts a JOIN users u ON u.id=a.user_id AND u.team_id=a.team_id
    JOIN teams t ON t.id=a.team_id AND t.owner_id=u.id
    WHERE a.run_id=$1 AND a.user_id=$2 AND u.deleted_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM internal_user_access ia WHERE ia.user_id=u.id AND ia.status='active')
      AND NOT EXISTS(SELECT 1 FROM datafast_e2e_accounts ea WHERE ea.run_id=a.run_id AND ea.user_id=a.user_id)
    FOR UPDATE OF a,u,t`,[run,userId])).rows[0];
  if(!a||!a.is_active||a.payment_confirmed_at||!['user','owner','agent','wholesaler','investor'].includes(a.role)||
    a.test_email!==String(a.email||'').trim().toLowerCase()) throw new ForbiddenException('Certification blocked: invalid v53 customer fixture');
  await requireFreshE2eAccount(c,userId,a.team_id);
  return {...a,run};
}
export function nextV53Case(slot:string,orders:{v53_case:string;status:string}[]):V53Case|null {
  if(slot==='A'){
    const decline=orders.find(o=>o.v53_case==='decline');
    if(!decline) return 'decline';
    if(decline.status==='declined'&&!orders.some(o=>o.v53_case==='approval_a')) return 'approval_a';
  }
  if(slot==='B'&&!orders.length) return 'approval_b';
  if(slot==='C'&&!orders.length&&process.env.DATAFAST_TOKENIZATION_ENABLED==='true') return 'tokenized';
  return null;
}
export async function v53Next(c:PoolClient,userId:string,cfg:{env:string;phase:number}){
  const a=await requireV53Account(c,userId,cfg);
  const orders=(await c.query('SELECT id,v53_case,status FROM datafast_checkout_orders WHERE user_id=$1 AND e2e_run_id=$2 AND v53_case IS NOT NULL AND v53_validation_closed_at IS NULL ORDER BY created_at',[userId,a.run])).rows;
  const next=nextV53Case(a.slot,orders);
  const last=orders[orders.length-1]||null;
  return {a,next,last};
}
export function v53Quote(scenario:V53Case){
  const prefix=scenario==='decline'?'DATAFAST_V53_DECLINE_':'DATAFAST_PHASE1_';
  const read=(k:string)=>{
    const raw=process.env[prefix+k+'_CENTS'];
    if(!raw||!/^\d{1,5}$/.test(raw)) throw new ServiceUnavailableException('Certification blocked: v53 tax quote not configured');
    return Number(raw);
  };
  const cents=scenario==='decline'?300:read('AMOUNT');
  if(cents!==(scenario==='decline'?300:312)) throw new ServiceUnavailableException('Certification blocked: invalid v53 amount');
  const tax={zeroRatedCents:read('BASE0'),taxableCents:read('BASEIMP'),vatCents:read('VAT')};
  try{datafastTaxFields(cents,tax);}catch{throw new ServiceUnavailableException('Certification blocked: invalid v53 tax breakdown');}
  return {cents,tax};
}
// Strict identity and tax comparison against server-sent values, never backfill.
export function v53GatewayMatches(row:any,r:any){
  const p=r?.customParameters;
  return r?.customer?.merchantCustomerId===merchantCustomerId(row.user_id)&&
    p?.SHOPPER_VAL_BASE0===datafastAmount(Number(row.zero_rated_cents))&&
    p?.SHOPPER_VAL_BASEIMP===datafastAmount(Number(row.taxable_cents))&&
    p?.SHOPPER_VAL_IVA===datafastAmount(Number(row.vat_cents));
}
// Only explicit documented declines, paired with matching response/order and HTTP 2xx/4xx.
const declineCodes=new Set(['800.100.151','800.100.152','800.100.155','800.100.157','800.100.159','800.100.165','800.100.168','800.100.170','800.100.171','800.100.174','800.100.176','800.100.179','800.100.190','800.100.197']);
export function v53Declined(row:any,code:string|null,matches:boolean,http:number){
  return row.v53_case==='decline'&&matches&&!!code&&declineCodes.has(code)&&((http>=200&&http<300)||(http>=400&&http<500));
}
