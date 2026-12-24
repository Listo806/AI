import { DatafastV53VoidService } from './datafast-v53-void.service';
import { DatafastReconciliationService } from './datafast-reconciliation.service';
import { Controller, Get, Post, Body, Req, Param, ParseUUIDPipe, UseGuards, BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { DatabaseService } from '../database/database.service';

@Controller('admin/datafast')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN, UserRole.ADMIN)
export class DatafastAdminController {
  constructor(private readonly db: DatabaseService, private readonly reconciliation: DatafastReconciliationService, private readonly v53Void:DatafastV53VoidService) {}

  @Get('customers/:id/payments')
  async payments(@Param('id', new ParseUUIDPipe()) id: string) {
    const result = await this.db.query(`
      SELECT * FROM (
        SELECT o.id, 'checkout' AS kind, o.environment, o.amount_cents, o.currency,
          o.status, o.result_code, o.provider_payment_id, o.created_at,o.v53_case,o.v53_validation_closed_at
        FROM datafast_checkout_orders o WHERE o.user_id=$1
        UNION ALL
        SELECT r.id, 'renewal' AS kind, g.environment, r.amount_cents, 'USD' AS currency,
          r.status, r.result_code, r.provider_payment_id, r.created_at,NULL::text AS v53_case,NULL::timestamptz AS v53_validation_closed_at
        FROM datafast_renewals r JOIN datafast_registrations g ON g.id=r.registration_id
        WHERE g.user_id=$1
      ) t ORDER BY created_at DESC, id DESC LIMIT 101`, [id]);
    return { items: await Promise.all(result.rows.slice(0,100).map(async p => {
      const cases = (await this.db.query(`SELECT id,action,amount_cents,note,actor_id,created_at FROM datafast_admin_cases WHERE ${p.kind==='checkout'?'checkout_id':'renewal_id'}=$1 ORDER BY created_at DESC`,[p.id])).rows;
      const certificationVoid=p.v53_case?(await this.db.query('SELECT id,status,response_json,http_status FROM datafast_v53_voids WHERE order_id=$1',[p.id])).rows[0]||null:null;
      return {...p, cases, certificationVoid, sandboxVoidEnabled:process.env.DATAFAST_ENV==='sandbox'&&process.env.DATAFAST_V53_ENABLED==='true'&&process.env.DATAFAST_V53_VOID_APPROVED==='true'&&p.v53_case==='approval_b'&&p.status==='verified'&&!certificationVoid, remaining_cents: Math.max(0, Number(p.amount_cents)-cases.filter(c=>c.action==='refund_request').reduce((n,c)=>n+Number(c.amount_cents),0))};
    })), truncated: result.rows.length>100, refundsEnabled: false };
  }
  @Post('customers/:id/payments/checkout/:paymentId/certification-void')
  async certificationVoid(@Req() req:any,@Param('id',new ParseUUIDPipe()) customer:string,@Param('paymentId',new ParseUUIDPipe()) payment:string,@Body() body:any){
    return this.v53Void.run(req.user?.id||req.user?.sub,customer,payment,body);
  }
  @Post('customers/:id/payments/:kind/:paymentId/reconcile')
  async reconcile(@Req() req: any, @Param('id',new ParseUUIDPipe()) customer: string, @Param('kind') kind: string, @Param('paymentId',new ParseUUIDPipe()) payment: string) {
    return this.reconciliation.run(customer, kind, payment, req.user?.id || req.user?.sub);
  }
  @Post('customers/:id/payments/:kind/:paymentId/cases')
  async createCase(@Req() req: any, @Param('id',new ParseUUIDPipe()) customer: string, @Param('kind') kind: string, @Param('paymentId',new ParseUUIDPipe()) payment: string, @Body() body: any) {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const actor = req.user?.id || req.user?.sub;
    if (!uuid.test(actor || '') || !uuid.test(body?.requestId || '') || !['checkout','renewal'].includes(kind) || !['refund_request','reconciliation_note'].includes(body?.action) || typeof body?.note !== 'string' || !body.note.trim() || body.note.length>1000) throw new BadRequestException('Invalid case details');
    const col = kind==='checkout'?'checkout_id':'renewal_id';
    return this.db.transaction(async c=>{
      const p = (await c.query(kind==='checkout' ? 'SELECT * FROM datafast_checkout_orders WHERE id=$1 AND user_id=$2 FOR UPDATE' : 'SELECT r.*,g.environment FROM datafast_renewals r JOIN datafast_registrations g ON g.id=r.registration_id WHERE r.id=$1 AND g.user_id=$2 FOR UPDATE OF r',[payment,customer])).rows[0];
      if (!p) throw new NotFoundException('Payment unavailable');
      const existing=(await c.query(`SELECT id,action,amount_cents,note,actor_id FROM datafast_admin_cases WHERE request_id=$1 AND ${col}=$2`,[body.requestId,payment])).rows[0];
      if(existing) { if(existing.actor_id!==actor || existing.action!==body.action || existing.note!==body.note.trim()) throw new ConflictException('Request already used'); return {id:existing.id, recorded:true, moneyMoved:false}; }
      let amount=0;
      if(body.action==='refund_request') {
        if(p.environment!=='production' || !p.provider_payment_id || !(kind==='checkout'?['verified','activated']:['paid']).includes(p.status)) throw new ConflictException('Payment not eligible');
        const reserved=Number((await c.query(`SELECT COALESCE(sum(amount_cents),0) AS total FROM datafast_admin_cases WHERE ${col}=$1 AND action='refund_request'`,[payment])).rows[0].total);
        const remaining=Number(p.amount_cents)-reserved;
        amount=body.type==='full'?remaining:body.type==='partial'?body.amountCents:0;
        if(!Number.isSafeInteger(amount)||amount<=0||amount>remaining) throw new ConflictException('Invalid refundable balance');
      } else if(p.status!=='review_required') throw new ConflictException('Payment does not require review');
      const row=(await c.query(`INSERT INTO datafast_admin_cases(${col},actor_id,action,amount_cents,note,request_id) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(request_id) DO NOTHING RETURNING id`,[payment,actor,body.action,amount,body.note.trim(),body.requestId])).rows[0];
      if(!row) throw new ConflictException('Request already used');
      return {id:row.id,recorded:true,moneyMoved:false};
    });
  }
}
