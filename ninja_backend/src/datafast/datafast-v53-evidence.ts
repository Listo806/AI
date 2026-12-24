import type {PoolClient} from 'pg';
import {phase2Projection} from './datafast-phase2-evidence';
import {merchantCustomerId} from './datafast-v53.guard';

export async function recordV53Evidence(c:PoolClient,row:any,r:any,httpStatus:number,matches:boolean,status:string){
  await c.query(`INSERT INTO datafast_v53_evidence(order_id,run_id,user_id,http_status,gateway_matches,verification_status,response_json,registration_returned)
    VALUES($1,$2,$3,$4,$5,$6,$7::jsonb,$8)
    ON CONFLICT(order_id) DO UPDATE SET http_status=EXCLUDED.http_status,gateway_matches=EXCLUDED.gateway_matches,
      verification_status=EXCLUDED.verification_status,response_json=EXCLUDED.response_json,
      registration_returned=EXCLUDED.registration_returned,captured_at=now()
    WHERE datafast_v53_evidence.verification_status NOT IN ('verified','declined')`,
    [row.id,row.e2e_run_id,row.user_id,httpStatus,matches,status,JSON.stringify(phase2Projection(r,merchantCustomerId(row.user_id))),typeof r?.registrationId==='string'&&r.registrationId.length>0]);
}
