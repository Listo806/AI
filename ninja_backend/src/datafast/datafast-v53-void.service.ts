import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DatafastConfigService } from './datafast-config.service';
import { DatafastClientService } from './datafast-client.service';
import { requireE2eRun, UUID } from './datafast-e2e-guard';
import { merchantCustomerId, requireV53Account } from './datafast-v53.guard';
import { phase2Projection, requirePhase2Certification } from './datafast-phase2-evidence';
import { datafastResultCode } from './datafast-result.util';

export function voidMatches(r:any,oldId:string,userId:string,http:number){
  return http>=200&&http<300&&datafastResultCode(r)==='000.100.112'&&r?.paymentType==='RF'&&
    r?.amount==='3.12'&&r?.currency==='USD'&&r?.referencedId===oldId&&
    typeof r?.id==='string'&&/^[A-Za-z0-9_-]{1,200}$/.test(r.id)&&r.id!==oldId&&
    r?.customer?.merchantCustomerId===merchantCustomerId(userId);
}
@Injectable()
export class DatafastV53VoidService {
  constructor(private db:DatabaseService,private config:DatafastConfigService,private gateway:DatafastClientService){}
  async run(actor:string,customer:string,orderId:string,input:any){
    const cfg=this.config.requireCheckout();
    requirePhase2Certification(cfg);
    if(process.env.DATAFAST_V53_ENABLED!=='true'||process.env.DATAFAST_V53_VOID_APPROVED!=='true')
      throw new ServiceUnavailableException('Certification void disabled: obtain Datafast approval');
    if(!UUID.test(actor||'')||input?.consent!==true||input?.acceptedAmountCents!==312||
       typeof input?.reason!=='string'||!input.reason.trim()||input.reason.length>1000)
      throw new BadRequestException('Confirm full sandbox void amount and reason');
    const run=await requireE2eRun(this.db);
    const claim=await this.db.transaction(async c=>{
      if(!(await c.query("SELECT 1 FROM internal_user_access WHERE user_id=$1 AND status='active' AND internal_role IN ('admin','super_admin')",[actor])).rows.length)
        throw new ForbiddenException('Internal admin required');
      await requireV53Account(c,customer,cfg,run);
      const order=(await c.query(`SELECT o.* FROM datafast_checkout_orders o JOIN datafast_v53_evidence e ON e.order_id=o.id AND e.verification_status='verified'
        WHERE o.id=$1 AND o.user_id=$2 AND o.e2e_run_id=$3 AND o.environment='sandbox' AND o.v53_case='approval_b'
        AND o.status='verified' AND o.result_code='000.100.112' AND o.amount_cents=312 AND o.subscription_id IS NULL FOR UPDATE OF o`,[orderId,customer,run])).rows[0];
      if(!order||!order.provider_payment_id)throw new NotFoundException('Verified certification purchase unavailable');
      const existing=(await c.query('SELECT id,status,response_json,http_status FROM datafast_v53_voids WHERE order_id=$1',[orderId])).rows[0];
      if(existing)return {existing,order,id:null};
      const id=(await c.query("INSERT INTO datafast_v53_voids(order_id,run_id,actor_id,amount_cents,reason,status) VALUES($1,$2,$3,312,$4,'sending') RETURNING id",[orderId,run,actor,input.reason.trim()])).rows[0].id;
      return {existing:null,order,id};
    });
    if(claim.existing)return {...claim.existing,sandbox:true,retryAllowed:false};
    let response:any=null,http:number|null=null;
    try{const result=await this.gateway.sandboxVoid(claim.order.provider_payment_id,'3.12');response=result.response;http=result.httpStatus;}catch{/* unknown outcome; never retry */}
    let verified=http!==null&&voidMatches(response,claim.order.provider_payment_id,customer,http);
    const projection=response?phase2Projection(response,merchantCustomerId(customer)):null;
    return this.db.transaction(async c=>{
      if(verified){
        await c.query('SELECT pg_advisory_xact_lock(hashtext($1))',[`datafast:sandbox:${response.id}`]);
        const duplicate=await c.query(`SELECT id FROM datafast_checkout_orders WHERE environment='sandbox' AND provider_payment_id=$1
          UNION ALL SELECT id FROM datafast_sandbox_recurring_tests WHERE provider_payment_id=$1
          UNION ALL SELECT id FROM datafast_v53_voids WHERE provider_payment_id=$1 AND id<>$2`,[response.id,claim.id]);
        if(duplicate.rows.length)verified=false;
      }
      const r=(await c.query(`UPDATE datafast_v53_voids SET status=$2,response_json=$3::jsonb,http_status=$4,provider_payment_id=$5,updated_at=now()
        WHERE id=$1 AND status='sending' RETURNING id,status,response_json,http_status`,[claim.id,verified?'verified':'review_required',projection?JSON.stringify(projection):null,http,verified?response.id:null])).rows[0];
      if(!r)throw new ConflictException('Certification void requires review');
      return {...r,sandbox:true,retryAllowed:false};
    });
  }
}
