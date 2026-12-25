import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { v53User, v53Quote } from './datafast-v53.guard';

export const V54_MONTHLY_CENTS=15700;
export const V54_ANNUAL_CENTS=80400; // existing direct-paid annual offer; not a new price
const flag=(key:string)=>process.env[key]==='true';
const listed=(key:string,id:string)=>(process.env[key]||'').split(',').map(v=>v.trim()).includes(id);
export function v54Offer(plan:string,billing:string) {
  if(plan!=='solo'||!['monthly','annual'].includes(billing)) throw new BadRequestException('Unsupported v54 offer');
  return billing==='monthly'?V54_MONTHLY_CENTS:V54_ANNUAL_CENTS;
}
export function v54ScanEnabled(userId:string) {
  return flag('DATAFAST_V54_ENABLED') && flag('DATAFAST_V54_SCAN_ENABLED') &&
    flag('DATAFAST_ENABLED') && flag('DATAFAST_PHASE1_ENABLED') && flag('DATAFAST_PHASE2_ENABLED') &&
    process.env.DATAFAST_ENV==='sandbox' && flag('DATAFAST_E2E_ENABLED') &&
    ['DATAFAST_PRODUCTION_APPROVED','DATAFAST_PRODUCTION_CHECKOUT_ENABLED','DATAFAST_ACTIVATION_ENABLED','DATAFAST_RECURRING_ENABLED','DATAFAST_RECURRING_APPROVED','TABOOLA_S2S_ENABLED'].every(k=>process.env[k]==='false') &&
    listed('DATAFAST_PHASE1_TEST_USER_IDS',userId) && listed('DATAFAST_V54_SCAN_USER_IDS',userId) && !v53User(userId);
}
export function v54Brands(production:boolean) {
  const brands=(process.env[production?'DATAFAST_PRODUCTION_BRANDS':'DATAFAST_SANDBOX_BRANDS']||'').split(/ +/).filter(Boolean);
  if(!brands.length||new Set(brands).size!==brands.length||brands.some(x=>!['VISA','MASTER'].includes(x))||
     (!production&&brands.join(' ')!=='VISA'))throw new ServiceUnavailableException('Card brands not configured');
  return brands.join(' ');
}
export function v54TestQuote() { return v53Quote('approval_a'); } // same certified USD 3.12 & exact tax split
