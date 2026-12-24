import { ServiceUnavailableException } from '@nestjs/common';
import type { PoolClient } from 'pg';
import { datafastResultCode } from './datafast-result.util';

export const certificationExportEnabled = () => process.env.DATAFAST_CERTIFICATION_EXPORT_ENABLED === 'true';
export function requirePhase2Certification(cfg:{env:string;phase:number}) {
  if (!certificationExportEnabled() || cfg.env!=='sandbox' || cfg.phase!==2 || process.env.DATAFAST_E2E_ENABLED!=='true')
    throw new ServiceUnavailableException('Certification blocked: isolated Phase 2 sandbox export must be enabled');
}

// Deliberately allowlist gateway field names and constrain values. Do not serialize
// card, customer profile (except explicitly matched merchantCustomerId), address, authentication, registration token, arbitrary descriptions,
// or any other response subtree. This is a redacted projection, not the raw response.
export function phase2Projection(r:any,expectedCustomerId?:string): Record<string,unknown> {
  const out:Record<string,unknown>={};
  const identifier=(v:unknown)=>typeof v==='string'&&/^[A-Za-z0-9._-]{1,200}$/.test(v)&&!/^\d{12,19}$/.test(v);
  for(const k of ['id','referencedId','merchantTransactionId','ndc','buildNumber'] as const)
    if(identifier(r?.[k])) out[k]=r[k];
  if(typeof r?.amount==='string'&&/^\d{1,8}\.\d{2}$/.test(r.amount)) out.amount=r.amount;
  if(['USD','EUR'].includes(r?.currency)) out.currency=r.currency;
  if(['DB','RF','PA','CP','RV','RB'].includes(r?.paymentType)) out.paymentType=r.paymentType;
  if(['VISA','MASTER','AMEX','DINERS','DISCOVER'].includes(r?.paymentBrand)) out.paymentBrand=r.paymentBrand;
  if(typeof r?.timestamp==='string'&&/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:?\d{2})?$/.test(r.timestamp)) out.timestamp=r.timestamp;
  const code=datafastResultCode(r);
  if(code) out.result={code};
  const details:Record<string,unknown>={};
  for(const k of ['AuthCode','Authcode','ReferenceNbr','ReferenceNo','Response','ResponseCode','AcquirerResponse','BatchNo','BatchNbr','TransactionId','TransactionID'] as const)
    if(identifier(r?.resultDetails?.[k])) details[k]=r.resultDetails[k];
  if(Object.keys(details).length) out.resultDetails=details;
  // Only the actual gateway response value; no customer profile or token.
  if(expectedCustomerId && /^[a-f0-9]{16}$/.test(expectedCustomerId) &&
      r?.customer?.merchantCustomerId===expectedCustomerId) out.customer={merchantCustomerId:r.customer.merchantCustomerId};
  const taxes:Record<string,string>={};
  for(const k of ['SHOPPER_VAL_BASE0','SHOPPER_VAL_BASEIMP','SHOPPER_VAL_IVA'] as const){
    const value=r?.customParameters?.[k];
    if(typeof value==='string'&&/^\d{1,8}\.\d{2}$/.test(value)) taxes[k]=value;
  }
  if(Object.keys(taxes).length) out.customParameters=taxes;
  return out;
}

export async function recordPhase2Evidence(c:PoolClient,row:any,r:any,httpStatus:number,matches:boolean,status:string) {
  await c.query(`INSERT INTO datafast_phase2_certification_evidence(order_id,run_id,user_id,http_status,gateway_matches,verification_status,response_json,registration_returned)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
    ON CONFLICT(order_id) DO UPDATE SET http_status=EXCLUDED.http_status,gateway_matches=EXCLUDED.gateway_matches,
      verification_status=EXCLUDED.verification_status,response_json=EXCLUDED.response_json,
      registration_returned=EXCLUDED.registration_returned,captured_at=now()
    WHERE datafast_phase2_certification_evidence.verification_status<>'verified'`,
    [row.id,row.e2e_run_id,row.user_id,httpStatus,matches,status,JSON.stringify(phase2Projection(r)),typeof r?.registrationId==='string'&&r.registrationId.length>0]);
}
