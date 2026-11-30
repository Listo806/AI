import { eodThreshold, challengePlanVerified, drawdownBreached } from './charts-demo-challenge';
import { Body, Controller, Get, Post, Param, ParseUUIDPipe, Query, Req, UseGuards, Header, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { UserRole } from '../users/entities/user.entity';
import { DatabaseService } from '../database/database.service';

@Controller('admin/charts/cutoff-reviews')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRole.SUPER_ADMIN)
export class ChartsDemoReviewController {
 constructor(private readonly db: DatabaseService) {}
 @Get()
 @Header('Cache-Control','no-store')
 async list(@Query('offset') offset='0') {
  if(!/^\d{1,7}$/.test(offset)) throw new BadRequestException('Invalid offset');
  return (await this.db.query(`SELECT r.account_id,r.generation,r.session_date::text,r.cutoff_at,r.created_at,EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE (x.account_id,x.generation,x.session_date)=(r.account_id,r.generation,r.session_date)) AS resolved,a.challenge_status,a.challenge_threshold,a.balance,
   (SELECT count(*) FROM charts_demo_cutoff_decisions d WHERE d.account_id=r.account_id AND d.generation=r.generation AND d.session_date=r.session_date) AS decision_count
   FROM charts_demo_cutoff_reviews r JOIN charts_demo_accounts a ON a.id=r.account_id AND a.generation=r.generation
   ORDER BY r.created_at DESC,r.account_id,r.session_date LIMIT 100 OFFSET $1`,[Number(offset)])).rows;
 }
 @Get('verification-queue')
 @Header('Cache-Control','no-store')
 async verificationQueue(@Query('offset') offset='0') {
  if(!/^\d{1,7}$/.test(offset)) throw new BadRequestException('Invalid offset');
  return (await this.db.query(`SELECT q.account_id,q.generation,q.revision,q.reason,q.first_seen_at,q.last_seen_at,a.challenge_status
   FROM charts_demo_verification_queue q JOIN charts_demo_accounts a ON a.id=q.account_id AND a.generation=q.generation
   WHERE a.challenge_status='target_reached_pending_checks' AND q.revision=charts_demo_pass_revision(a.id)
   ORDER BY q.first_seen_at,q.account_id LIMIT 100 OFFSET $1`,[Number(offset)])).rows;
 }
 @Get('verification-queue/:id/:revision')
 @Header('Cache-Control','no-store')
 async verificationDetail(@Param('id',ParseUUIDPipe) id:string,@Param('revision') revision:string) {
  if(!/^[a-f0-9]{64}$/.test(revision))throw new BadRequestException('Invalid revision');
  return this.db.transaction(async c=>{
   await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const review=(await c.query(`SELECT q.*,a.challenge_status,a.balance,a.challenge_threshold,charts_demo_pass_revision(a.id)=q.revision AS current FROM charts_demo_verification_queue q JOIN charts_demo_accounts a ON a.id=q.account_id AND a.generation=q.generation WHERE q.account_id=$1 AND q.revision=$2`,[id,revision])).rows[0];
   if(!review)throw new NotFoundException('Verification review not found');
   const decisions=(await c.query('SELECT * FROM charts_demo_verification_decisions WHERE account_id=$1 AND generation=$2 ORDER BY id DESC LIMIT 1001',[id,review.generation])).rows;
   return {review,decisions:decisions.slice(0,1000),truncated:decisions.length>1000};
  });
 }
 @Post('verification-queue/:id/:revision/decisions')
 async verificationDecision(@Param('id',ParseUUIDPipe) id:string,@Param('revision') revision:string,@Req() req:any,@Body() body:any){
  if(!/^[a-f0-9]{64}$/.test(revision)||!['hold','release_for_reverification'].includes(body?.decision)||body?.confirm!==true||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>4000||typeof body.evidence!=='string'||!body.evidence.trim()||body.evidence.length>12000)throw new BadRequestException('Invalid verification decision');
  return this.db.transaction(async c=>{
   const a=(await c.query("SELECT id,generation,challenge_status FROM charts_demo_accounts WHERE id=$1 AND account_type='challenge' FOR UPDATE",[id])).rows[0];
   if(!a)throw new NotFoundException('Challenge not found');
   const current=(await c.query('SELECT charts_demo_pass_revision($1) AS revision',[id])).rows[0]?.revision;
   if(a.challenge_status!=='target_reached_pending_checks'||current!==revision)throw new ConflictException('Review is stale; refresh');
   const last=(await c.query('SELECT decision,revision FROM charts_demo_verification_decisions WHERE account_id=$1 AND generation=$2 ORDER BY id DESC LIMIT 1',[id,a.generation])).rows[0];
   if(last?.decision===body.decision&&last.revision===revision)throw new ConflictException('Decision already recorded');
   const result=(await c.query(`INSERT INTO charts_demo_verification_decisions(account_id,generation,revision,reviewer_id,decision,reason,evidence) SELECT account_id,generation,revision,$4,$5,$6,$7 FROM charts_demo_verification_queue WHERE account_id=$1 AND generation=$2 AND revision=$3 RETURNING id,created_at`,[id,a.generation,revision,req.user.id,body.decision,body.reason.trim(),body.evidence.trim()])).rows[0];
   if(!result)throw new NotFoundException('Verification review not found');
   return {...result,passed:false,unlocked:false};
  });
 }
 @Get(':id/:day')
 @Header('Cache-Control','no-store')
 async detail(@Param('id',ParseUUIDPipe) id:string,@Param('day') day:string) {
  this.checkDay(day);
  return this.db.transaction(async c=>{
   await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const r=(await c.query(`SELECT r.*,EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE (x.account_id,x.generation,x.session_date)=(r.account_id,r.generation,r.session_date)) AS resolved,a.challenge_status,a.challenge_threshold,a.balance FROM charts_demo_cutoff_reviews r JOIN charts_demo_accounts a ON a.id=r.account_id AND a.generation=r.generation WHERE r.account_id=$1 AND r.session_date=$2::date`,[id,day])).rows[0];
   if(!r) throw new NotFoundException('Review not found');
   const args=[id,r.generation,day];
   const decisions=(await c.query('SELECT * FROM charts_demo_cutoff_decisions WHERE account_id=$1 AND generation=$2 AND session_date=$3::date ORDER BY created_at,id LIMIT 1001',args)).rows;
   const executions=(await c.query('SELECT * FROM charts_demo_executions WHERE account_id=$1 AND generation=$2 AND assigned_session_date=$3::date ORDER BY executed_at,id LIMIT 1001',args)).rows;
   const ledger=(await c.query('SELECT * FROM charts_demo_ledger WHERE account_id=$1 AND generation=$2 AND assigned_session_date=$3::date ORDER BY occurred_at,id LIMIT 1001',args)).rows;
   const monitoring=(await c.query(`SELECT observed_at,phase,equity,threshold FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2 AND observed_at >= (( ($3::date-1)+time '18:00') AT TIME ZONE 'America/New_York') ORDER BY observed_at DESC,id DESC LIMIT 1001`,args)).rows;
   const reconciliation=(await c.query(`SELECT
    (SELECT count(*) FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL) AS open_positions,
    (SELECT count(*) FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending') AS pending_orders,
    (SELECT COALESCE(sum(realized-commission-swap),0) FROM charts_demo_executions WHERE account_id=$1 AND generation=$2 AND assigned_session_date=$3::date) AS assigned_execution_net,
    (SELECT COALESCE(sum(amount),0) FROM charts_demo_ledger WHERE account_id=$1 AND generation=$2 AND assigned_session_date=$3::date) AS assigned_ledger_net`,args)).rows[0];
   return {review:r,monitoring:monitoring.slice(0,1000),reconciliation,decisions:decisions.slice(0,1000),executions:executions.slice(0,1000),ledger:ledger.slice(0,1000),truncated:[decisions,executions,ledger,monitoring].some(x=>x.length>1000)};
  });
 }
 @Post(':id/:day/decisions')
 async decide(@Param('id',ParseUUIDPipe) id:string,@Param('day') day:string,@Req() req:any,@Body() body:any) {
  this.checkDay(day);
  const decision=body?.decision,reason=body?.reason,evidence=body?.evidence,adjustment=body?.proposedAdjustment;
  if(!['hold','evidence_reviewed','adjustment_proposed'].includes(decision)||typeof reason!=='string'||!reason.trim()||reason.length>4000||!evidence||typeof evidence!=='object'||Array.isArray(evidence)||!Object.keys(evidence).length||JSON.stringify(evidence).length>32000) throw new BadRequestException('Invalid review decision');
  if(decision==='adjustment_proposed' ? typeof adjustment!=='string'||! /^-?\d{1,16}(\.\d{1,8})?$/.test(adjustment) : adjustment!=null) throw new BadRequestException('Invalid proposed adjustment');
  return this.db.transaction(async c=>{
   const a=(await c.query("SELECT id,generation,challenge_cutoff_exception FROM charts_demo_accounts WHERE id=$1 AND account_type='challenge' FOR UPDATE",[id])).rows[0];
   if(!a) throw new NotFoundException('Challenge not found');
   if(!a.challenge_cutoff_exception) throw new ConflictException('No active cutoff exception');
   const r=(await c.query(`INSERT INTO charts_demo_cutoff_decisions(account_id,generation,session_date,reviewer_id,decision,reason,evidence,proposed_adjustment)
    SELECT account_id,generation,session_date,$4,$5,$6,$7::jsonb,$8::numeric FROM charts_demo_cutoff_reviews WHERE account_id=$1 AND generation=$2 AND session_date=$3::date RETURNING id,created_at`,[id,a.generation,day,req.user.id,decision,reason.trim(),JSON.stringify(evidence),adjustment??null])).rows[0];
   if(!r) throw new NotFoundException('Review not found');
   return {...r,unlocked:false,adjustmentApplied:false};
  });
 }
 @Post(':id/:day/resolve')
 async resolve(@Param('id',ParseUUIDPipe) id:string,@Param('day') day:string,@Req() req:any,@Body() body:any) {
  this.checkDay(day);
  if(body?.confirm!==true||body?.monitoringReviewed!==true||typeof body.reason!=='string'||!body.reason.trim()||body.reason.length>4000||typeof body.evidence!=='string'||!body.evidence.trim()||body.evidence.length>12000||typeof body.adjustment!=='string'||! /^-?\d{1,16}(\.\d{1,8})?$/.test(body.adjustment)) throw new BadRequestException('Explicit monitoring review, evidence and adjustment required');
  return this.db.transaction(async c=>{
   const a=(await c.query("SELECT * FROM charts_demo_accounts WHERE id=$1 AND account_type='challenge' FOR UPDATE",[id])).rows[0];
   if(!a)throw new NotFoundException('Challenge not found');
   const args=[id,a.generation,day];
   const existing=(await c.query('SELECT * FROM charts_demo_cutoff_resolutions WHERE account_id=$1 AND generation=$2 AND session_date=$3::date',args)).rows[0];
   if(existing)throw new ConflictException('Already resolved; refresh the review');
   if(!a.challenge_cutoff_exception||!['in_progress','target_reached_pending_checks','breached'].includes(a.challenge_status)||!challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage)))throw new ConflictException('Invalid challenge state');
   const r=(await c.query(`SELECT r.*, (r.cutoff_at<=clock_timestamp()) AS elapsed FROM charts_demo_cutoff_reviews r WHERE account_id=$1 AND generation=$2 AND session_date=$3::date`,args)).rows[0];
   if(!r?.elapsed)throw new ConflictException('Cutoff not completed');
   // Resolve a continuous locked interval atomically. Later sessions must have no
   // independent activity; all delayed P/L must already belong to the original day.
   const span=(await c.query(`SELECT d::date::text AS day FROM generate_series($3::date+1,(clock_timestamp() AT TIME ZONE 'America/New_York')::date,interval '1 day') d WHERE extract(isodow from d)<=5 AND ((d::date+time '16:10') AT TIME ZONE 'America/New_York')<=clock_timestamp() AND (EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=$1 AND p.generation=$2 AND p.opened_at<=((d::date+time '16:10') AT TIME ZONE 'America/New_York') AND p.closed_at>((d::date+time '16:10') AT TIME ZONE 'America/New_York')) OR EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=$1 AND o.generation=$2 AND o.kind IN ('limit','stop') AND o.created_at<=((d::date+time '16:10') AT TIME ZONE 'America/New_York') AND o.terminal_at>((d::date+time '16:10') AT TIME ZONE 'America/New_York'))) ORDER BY d LIMIT 31`,args)).rows;
   if(span.length>30 || (span.length && Date.parse(span[span.length-1].day)-Date.parse(day)>45*86400000))throw new ConflictException('Review interval exceeds 30 affected sessions');
   const affected=[day,...span.map(x=>x.day)];
   if(span.length && body.confirmMultiSession!==true)throw new ConflictException('Explicit multi-session review required: '+affected.join(', '));
   const checks=(await c.query(`SELECT
    EXISTS(SELECT 1 FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL) OR EXISTS(SELECT 1 FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending') AS exposure,
    EXISTS(SELECT 1 FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND opened_at>(($3::date+time '16:10') AT TIME ZONE 'America/New_York')) OR EXISTS(SELECT 1 FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND created_at>(($3::date+time '16:10') AT TIME ZONE 'America/New_York')) AS later_activity,
    EXISTS(SELECT 1 FROM charts_demo_cutoff_reviews r WHERE r.account_id=$1 AND r.generation=$2 AND NOT (r.session_date=ANY($4::date[])) AND NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE (x.account_id,x.generation,x.session_date)=(r.account_id,r.generation,r.session_date))) AS other_review,
    EXISTS(SELECT 1 FROM charts_demo_challenge_days WHERE account_id=$1 AND trading_day >= $3::date) AS finalized,
    EXISTS(SELECT 1 FROM generate_series((SELECT (created_at AT TIME ZONE 'America/New_York')::date FROM charts_demo_accounts WHERE id=$1),$3::date-1,interval '1 day') d WHERE extract(isodow from d)<=5 AND NOT EXISTS(SELECT 1 FROM charts_demo_challenge_days h WHERE h.account_id=$1 AND h.trading_day=d::date) AND (SELECT created_at FROM charts_demo_accounts WHERE id=$1)<=((d::date+time '16:10') AT TIME ZONE 'America/New_York')) AS earlier_gap,
    EXISTS(SELECT 1 FROM charts_demo_executions WHERE account_id=$1 AND generation=$2 AND executed_at>(($3::date+time '16:10') AT TIME ZONE 'America/New_York') AND assigned_session_date IS DISTINCT FROM $3::date) AS later_execution,
    EXISTS(SELECT 1 FROM charts_demo_ledger WHERE account_id=$1 AND generation=$2 AND occurred_at>(($3::date+time '16:10') AT TIME ZONE 'America/New_York') AND assigned_session_date IS DISTINCT FROM $3::date) AS later_ledger,
    EXISTS(SELECT 1 FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2 AND equity<=threshold) AS breach`,[...args,affected])).rows[0];
   if(checks.exposure||checks.later_activity||checks.other_review||checks.finalized||checks.earlier_gap||checks.later_execution||checks.later_ledger)throw new ConflictException('Unreconciled exposure, session sequence or later activity; keep account locked');
   const totals=(await c.query(`WITH p AS (SELECT COALESCE((SELECT closing_balance FROM charts_demo_challenge_days WHERE account_id=$1 ORDER BY trading_day DESC LIMIT 1),starting_balance) AS prior,balance FROM charts_demo_accounts WHERE id=$1), e AS (SELECT COALESCE(sum(realized-commission-swap),0) AS net FROM charts_demo_executions WHERE account_id=$1 AND generation=$2 AND (assigned_session_date=$3::date OR (assigned_session_date IS NULL AND executed_at BETWEEN ((($3::date-1)+time '18:00') AT TIME ZONE 'America/New_York') AND (($3::date+time '16:10') AT TIME ZONE 'America/New_York')))), l AS (SELECT COALESCE(sum(amount),0) AS net FROM charts_demo_ledger WHERE account_id=$1 AND generation=$2 AND kind IN ('realized','commission','swap') AND (assigned_session_date=$3::date OR (assigned_session_date IS NULL AND occurred_at BETWEEN ((($3::date-1)+time '18:00') AT TIME ZONE 'America/New_York') AND (($3::date+time '16:10') AT TIME ZONE 'America/New_York')))) SELECT e.net=l.net AND p.prior+l.net=p.balance AS reconciled,(p.balance+$4::numeric)::text AS closing,(l.net+$4::numeric)::text AS net FROM p,e,l`,[...args,body.adjustment])).rows[0];
   if(!totals.reconciled)throw new ConflictException('Execution and ledger mismatch');
   const threshold=eodThreshold(a.starting_balance,a.rules.allowance,a.challenge_threshold,totals.closing);
   const decision=(await c.query(`INSERT INTO charts_demo_cutoff_decisions(account_id,generation,session_date,reviewer_id,decision,reason,evidence,proposed_adjustment) VALUES($1,$2,$3::date,$4,'adjustment_proposed',$5,$6::jsonb,$7::numeric) RETURNING id`,[...args,req.user.id,body.reason.trim(),JSON.stringify({reference:body.evidence,monitoringReviewed:true,resolution:true}),body.adjustment])).rows[0];
   await c.query(`INSERT INTO charts_demo_cutoff_resolutions(account_id,generation,session_date,decision_id,adjustment,closing_balance,threshold) VALUES($1,$2,$3::date,$4,$5,$6,$7)`,[...args,decision.id,body.adjustment,totals.closing,threshold]);
   await c.query(`INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount,assigned_session_date) SELECT $1,$2,'review_adjustment',$3::numeric,$4::date WHERE $3::numeric<>0`,[id,'review:'+decision.id,body.adjustment,day]);
   await c.query('INSERT INTO charts_demo_challenge_days(account_id,trading_day,closing_balance,net_profit,threshold) VALUES($1,$2::date,$3,$4,$5)',[id,day,totals.closing,totals.net,threshold]);
   // No later independent executions or ledger entries passed the checks above.
   // Finalize intervening weekdays in order, with zero incremental P/L.
   if(span.length){
    const subsequent=(await c.query(`SELECT d::date::text AS day FROM generate_series($1::date+1,$2::date,interval '1 day') d WHERE extract(isodow from d)<=5 ORDER BY d`,[day,affected[affected.length-1]])).rows;
    for(const item of subsequent){
     const next=item.day;
     if(affected.includes(next)){
      await c.query(`INSERT INTO charts_demo_cutoff_reviews(account_id,generation,session_date,cutoff_at) VALUES($1,$2,$3::date,($3::date+time '16:10') AT TIME ZONE 'America/New_York') ON CONFLICT DO NOTHING`,[id,a.generation,next]);
      const audit=(await c.query(`INSERT INTO charts_demo_cutoff_decisions(account_id,generation,session_date,reviewer_id,decision,reason,evidence,proposed_adjustment) VALUES($1,$2,$3::date,$4,'adjustment_proposed',$5,$6::jsonb,0) RETURNING id`,[id,a.generation,next,req.user.id,body.reason.trim(),JSON.stringify({reference:body.evidence,monitoringReviewed:true,originalSession:day,originalDecision:decision.id})])).rows[0];
      await c.query(`INSERT INTO charts_demo_cutoff_resolutions(account_id,generation,session_date,decision_id,adjustment,closing_balance,threshold) VALUES($1,$2,$3::date,$4,0,$5,$6)`,[id,a.generation,next,audit.id,totals.closing,threshold]);
     }
     await c.query('INSERT INTO charts_demo_challenge_days(account_id,trading_day,closing_balance,net_profit,threshold) VALUES($1,$2::date,$3,0,$4)',[id,next,totals.closing,threshold]);
    }
   }
   const breached=a.challenge_status==='breached'||checks.breach||drawdownBreached(a.balance,a.challenge_threshold)||drawdownBreached(totals.closing,threshold);
   await c.query(`UPDATE charts_demo_accounts SET balance=$2,challenge_threshold=$3,challenge_cutoff_exception=false,challenge_cutoff_day=NULL,challenge_status=$4 WHERE id=$1`,[id,totals.closing,threshold,breached?'breached':'in_progress']);
   return {resolved:true,adjustmentApplied:body.adjustment,threshold,unlocked:!breached&&a.stopout_active===false};
  });
 }
 private checkDay(day:string){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||!Number.isFinite(Date.parse(day))||new Date(day).toISOString().slice(0,10)!==day) throw new BadRequestException('Invalid session date');
 }
}
