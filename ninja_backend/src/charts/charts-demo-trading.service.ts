import { practiceLiveSpec, executionSessionOpen, isPracticePilot, validatePilotSnapshot } from './charts-demo-practice-live';
import { practiceTestSpec } from './charts-demo-practice-test';
import { approvedEntrySpec, approvedExposure } from './charts-demo-instrument-approval';
import { storedPassAllowed } from './charts-demo-pass-transition';
import { equityCoverageSummary, equityAuditBlockers } from './charts-demo-equity-coverage';
import { canResolveCutoffFlag, challengeDayReconciled, challengePassingCandidate, challengePlanVerified, cutoffNeedsReview, challengeClosingWindow, challengeVerificationBlockers, drawdownBreached, lastChallengeCutoff, eodThreshold, consistencySatisfied, targetReached, challengeHistoryReconciled, challengeSession, challengeExposurePreflight, Exposure } from './charts-demo-challenge';
import { Decimal } from './charts-demo-decimal';
import { Injectable, BadRequestException, NotFoundException, ConflictException, ServiceUnavailableException, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { fetchDemoHistory } from './charts-demo-history-feed';
import { fetchDemoQuotes } from './charts-demo-feed';
import { validateQuote, validateVolume, validateProtection, executionPrice, accountValues, grossProfit, margin, Instrument, Quote, Conversion, pendingTriggered, protectionTriggered } from './charts-demo-execution';
import { PoolClient } from 'pg';
import { earlyCutoffDue, challengeInstrumentEnd } from './charts-demo-calendar';

// Execution remains gated by approved instrument and session settings.
@Injectable()
export class ChartsDemoTradingService implements OnModuleInit, OnModuleDestroy {
 private tickTimer?: ReturnType<typeof setInterval>; private tickBusy=false;
 private timer?: ReturnType<typeof setInterval>; private busy=false; private readonly logger=new Logger(ChartsDemoTradingService.name);
 onModuleInit(){if(process.env.CHARTS_DEMO_BACKGROUND_ENABLED==='true'){this.timer=setInterval(()=>void this.sweep(),2000);this.tickTimer=setInterval(()=>void this.archiveTicks(),2000);}}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);if(this.tickTimer)clearInterval(this.tickTimer);}
 private async recoverHistory(symbol:string){
  const recent=(await this.db.query("SELECT 1 FROM charts_demo_history_recovery_attempts WHERE symbol=$1 AND attempted_at>clock_timestamp()-interval '5 minutes' LIMIT 1",[symbol])).rows;
  if(recent.length)return;
  let ticks:Quote[];try{ticks=await fetchDemoHistory(symbol);}catch{await this.db.query("INSERT INTO charts_demo_history_recovery_attempts(symbol,outcome,tick_count) VALUES($1,'error',0)",[symbol]);return;}
  if(ticks.length)await this.db.query(`INSERT INTO charts_demo_quote_ticks(symbol,provider_at,bid,ask,stale,market_state) SELECT $1,to_timestamp(t.ts/1000),t.bid,t.ask,t.stale,t.state FROM jsonb_to_recordset($2::jsonb) AS t(ts double precision,bid numeric,ask numeric,stale boolean,state text) ON CONFLICT DO NOTHING`,[symbol,JSON.stringify(ticks.map(q=>({ts:q.timestamp,bid:q.bid,ask:q.ask,stale:q.stale??null,state:q.marketState??null})))]);
  await this.db.query("INSERT INTO charts_demo_history_recovery_attempts(symbol,outcome,tick_count,oldest_at,newest_at) VALUES($1,$2,$3,to_timestamp($4::double precision/1000),to_timestamp($5::double precision/1000))",[symbol,ticks.length?'received':'empty',ticks.length,ticks[0]?.timestamp??null,ticks[ticks.length-1]?.timestamp??null]);
 }
 private async archiveTicks(){
  if(this.tickBusy)return;this.tickBusy=true;
  try{
   const rows=(await this.db.query('SELECT symbol FROM charts_demo_instruments WHERE enabled ORDER BY symbol')).rows;
   const symbols:string[]=rows.map(r=>r.symbol);
   if(process.env.CHARTS_DEMO_PRACTICE_PILOT_ENABLED==='true')for(const symbol of ['USDJPY','GBPJPY','XAUUSD','XAGUSD'])if(!symbols.includes(symbol))symbols.push(symbol);
   for(let i=0;i<symbols.length;i+=10){
    const batch=symbols.slice(i,i+10);let quotes:Quote[]=[];let failed=false;
    try{quotes=await fetchDemoQuotes(batch);}catch{failed=true;}
    for(const symbol of batch){const q=quotes.find(x=>x.symbol===symbol);
     if(q)await this.db.query('INSERT INTO charts_demo_quote_ticks(symbol,provider_at,bid,ask,stale,market_state) VALUES($1,to_timestamp($2::double precision/1000),$3,$4,$5,$6) ON CONFLICT DO NOTHING',[symbol,q.timestamp,q.bid,q.ask,q.stale??null,q.marketState??null]);
     await this.db.query('INSERT INTO charts_demo_quote_poll_events(symbol,provider_at,outcome) VALUES($1,to_timestamp($2::double precision/1000),$3)',[symbol,q?.timestamp??null,failed?'error':q?'received':'missing']);
     if(process.env.CHARTS_DEMO_HISTORY_RECOVERY_ENABLED==='true'&&(!q||q.stale!==false||Date.now()-q.timestamp>10000))await this.recoverHistory(symbol);
    }
   }
  }catch{this.logger.error('Demo tick archive failed');}finally{this.tickBusy=false;}
 }
 private async sweep(){if(this.busy||process.env.CHARTS_DEMO_EXECUTION_ENABLED!=='true')return;this.busy=true;try{const rows=(await this.db.query("SELECT id FROM charts_demo_accounts a WHERE (account_type='challenge' AND challenge_status IN ('in_progress','target_reached_pending_checks','breached') AND (challenge_status<>'breached' OR challenge_cutoff_exception OR EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=a.id AND p.generation=a.generation AND p.closed_at IS NULL) OR EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=a.id AND o.generation=a.generation AND o.status='pending'))) OR (account_type='practice' AND (EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=a.id AND p.generation=a.generation AND p.closed_at IS NULL) OR EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=a.id AND o.generation=a.generation AND o.status='pending'))) ORDER BY id")).rows;for(let i=0;i<rows.length;i+=4){await Promise.all(rows.slice(i,i+4).map(async a=>{try{await this.processAccount(a.id);}catch(e){this.logger.warn(`Demo processing failed for ${a.id}`);}}));}}catch(e){this.logger.error('Demo sweep failed');}finally{this.busy=false;}}
 constructor(private readonly db:DatabaseService){}
 private spec(row:any, leverage:number,a:any):Instrument {
  try{return practiceTestSpec(row,a,process.env,Date.now())??practiceLiveSpec(row,a,process.env)??approvedEntrySpec(row,leverage);}catch(e){throw new BadRequestException((e as Error).message);}
 }
 private async quote(s:Instrument):Promise<Quote>{
  try {const row=(await this.db.query('SELECT symbol,enabled,specification FROM charts_demo_instruments WHERE symbol=$1',[s.symbol])).rows[0]; if(isPracticePilot(s)){validatePilotSnapshot(row,s);}else if((s as any).practiceTestAccount){const test=practiceTestSpec(row,{id:(s as any).practiceTestAccount,account_type:'practice',leverage:s.leverage},process.env,Date.now());if(!test)throw Error('Test window unavailable');(s as any).calendar=(test as any).calendar;(s as any).openStates=['open'];}else {if(!row?.enabled || row.specification?.approved!==true || row.specification?.sessionPolicy!=='provider-confirmed') throw new Error('Instrument unavailable'); (s as any).calendar=row.specification.calendar; (s as any).openStates=row.specification.openStates;} const q=(await fetchDemoQuotes([s.symbol]))[0]; validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);return q;} catch {throw new ServiceUnavailableException('Executable quote unavailable');}
 }
 private async conversion(s:Instrument):Promise<Conversion>{
  if(s.quoteCurrency!=='JPY')return {};
  try {const q=(await fetchDemoQuotes(['USDJPY']))[0];if(!q)throw new Error('Missing conversion');return {usdJpy:q};}catch{throw new ServiceUnavailableException('Currency conversion unavailable');}
 }
 private async values(c:PoolClient,a:any){
  const rows=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND closed_at IS NULL AND volume>0',[a.id])).rows;
  const positions=await Promise.all(rows.map(async p=>{const instrument=p.execution_spec as Instrument;if(!instrument)throw new ConflictException('Missing position specification');return {id:p.id,side:p.side,entry:Number(p.entry_price),volume:Number(p.volume),instrument,quote:await this.quote(instrument),conversion:await this.conversion(instrument)};}));
  const now=Date.now();for(const p of positions)validateQuote(p.quote,p.instrument,now,executionSessionOpen(p.instrument,now),(p.instrument as any).openStates??[]);return {...accountValues(Number(a.balance),positions,now),positionValues:positions.map(p=>({id:p.id,currentPrice:executionPrice(p.side,p.quote,true),unrealizedProfit:grossProfit(p.side,p.entry,executionPrice(p.side,p.quote,true),p.volume,p.instrument,p.conversion,now)}))};
 }
 /** Account row must already be locked. Weights are server-owned, never supplied by the client. */
 private async challengeEntryReason(c:PoolClient,a:any,s:Instrument,volume:number,now:number):Promise<string|null>{
  const end=challengeInstrumentEnd((s as any).calendar,now);
  if(end===null||earlyCutoffDue(end,now))return 'instrument_cutoff_unavailable';
  if(!challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage)))return 'challenge_rules_unverified';
  const rows=(await c.query('SELECT volume,execution_spec FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0',[a.id,a.generation])).rows;
  const exposure=(spec:any,v:number):Exposure=>({volume:v,approved:approvedExposure(spec),standardEquivalentPerLot:spec?.challengeSizing?.standardEquivalentPerLot});
  const missing=(await c.query(`SELECT EXISTS(SELECT 1 FROM generate_series(($2::timestamptz AT TIME ZONE 'America/New_York')::date,$3::date,interval '1 day') d WHERE EXTRACT(ISODOW FROM d)<=5 AND NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE x.account_id=$1 AND x.generation=$4 AND x.session_date=d::date) AND ($2::timestamptz AT TIME ZONE 'America/New_York') <= d::date+time '16:10' AND NOT EXISTS(SELECT 1 FROM charts_demo_challenge_days h WHERE h.account_id=$1 AND h.trading_day=d::date)) AS missing`,[a.id,a.created_at,lastChallengeCutoff(now)])).rows[0];
  if(missing?.missing!==false)return 'challenge_eod_unverified';
  return challengeExposurePreflight({status:a.challenge_status,cutoffException:a.challenge_cutoff_exception!==false,stopout:a.stopout_active!==false,now,existing:rows.map(p=>exposure(p.execution_spec,Number(p.volume))),candidate:exposure(s,volume),cap:a.rules.standardContracts});
 }
 async command(user:string,id:string,b:any){
  if(process.env.CHARTS_DEMO_EXECUTION_ENABLED!=='true')throw new ServiceUnavailableException('Simulation disabled');
  if(typeof b?.requestKey!=='string'||! /^[A-Za-z0-9_-]{16,100}$/.test(b.requestKey))throw new BadRequestException('Invalid request key');
  if(!['market','close','modify','pending','cancel','bulkClose'].includes(b.action))throw new BadRequestException('Unsupported action');
  const payload=JSON.stringify(b);
  try{const outcome=await this.db.transaction(async c=>{
   const a=(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,user])).rows[0];
   if(!a)throw new NotFoundException('Account not found');
   const old=(await c.query('SELECT result,payload=$3::jsonb AS same FROM charts_demo_commands WHERE account_id=$1 AND request_key=$2',[id,b.requestKey,payload])).rows[0];
   if(old){if(!old.same)throw new ConflictException('Request key reused');return old.result;}
   if(a.account_type!=='practice'&&a.account_type!=='challenge')throw new BadRequestException('Unsupported account');
   if(a.account_type==='practice'&&['market','pending'].includes(b.action)&&process.env.CHARTS_DEMO_BACKGROUND_ENABLED!=='true')throw new ServiceUnavailableException('Practice background processing disabled');
   if(a.account_type==='challenge'&&['market','pending','modify'].includes(b.action)){
    if(process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='true'||process.env.CHARTS_DEMO_BACKGROUND_ENABLED!=='true')throw new BadRequestException('Challenge execution not enabled');
    if(b.action==='modify'&&(!challengeSession(Date.now()).open||challengeClosingWindow(Date.now())||a.challenge_cutoff_exception||!['in_progress','target_reached_pending_checks'].includes(a.challenge_status)))throw new BadRequestException('Challenge modification unavailable');
   }
   // Commit positive breach evidence even when the requested exposure must be rejected.
   if(a.account_type==='challenge'&&['market','pending','modify'].includes(b.action)){
    const observed=(await c.query('SELECT EXISTS(SELECT 1 FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2 AND equity<=threshold) AS breached',[id,a.generation])).rows[0];
    if(a.challenge_status==='breached'||(observed?.breached===true&&['in_progress','target_reached_pending_checks'].includes(a.challenge_status))){
     await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1 AND challenge_status IN ('in_progress','target_reached_pending_checks')",[id]);
     await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending' AND EXISTS(SELECT 1 FROM charts_demo_accounts WHERE id=$1 AND challenge_status='breached')",[id,a.generation]);
     return {__challengeRiskRejected:true};
    }
   }
   if(a.account_type==='challenge'&&['close','bulkClose'].includes(b.action))await this.auditCurrentEquity(c,a,'before_risk');
   let result:any;
   if(b.action==='bulkClose'){
    if(!['all','winning','losing'].includes(b.scope))throw new BadRequestException('Invalid bulk scope');
    const rows=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 ORDER BY id',[id,a.generation])).rows;
    const closed:any[]=[], skipped:any[]=[];
    for(const p of rows){
     const s=p.execution_spec as Instrument;let price:number,realized:number;const volume=Number(p.volume);
     try{const q=await this.quote(s),conversion=await this.conversion(s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);price=executionPrice(p.side,q,true);realized=grossProfit(p.side,Number(p.entry_price),price,volume,s,conversion);}catch{await this.exception(c,id,p.id,'bulk_quote_unavailable');skipped.push({positionId:p.id,reason:'quote_unavailable'});continue;}
     if((b.scope==='winning'&&realized<=0)||(b.scope==='losing'&&realized>=0))continue;
     const key=b.requestKey+':'+p.id;
     await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=clock_timestamp() WHERE account_id=$1 AND id=$2',[id,p.id]);
     await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason) VALUES($1,$2,$3,$4,'out',$5,$6,$7,'bulk_close')",[id,p.order_id,p.id,key,volume,price,realized]);
     await this.ledger(c,id,key+':pnl','realized',realized);closed.push({positionId:p.id,price,volume,realized});
    }
    result={closed,skipped};
   }else if(b.action==='cancel'){
    const o=(await c.query("UPDATE charts_demo_orders SET status='canceled' WHERE account_id=$1 AND id=$2 AND generation=$3 AND status='pending' RETURNING id",[id,b.orderId,a.generation])).rows[0];if(!o)throw new NotFoundException('Pending order not found');result={orderId:o.id,status:'canceled'};
   }else if(b.action==='market'||b.action==='pending'){
    if(!['buy','sell'].includes(b.side)||typeof b.volume!=='number'||typeof b.symbol!=='string')throw new BadRequestException('Invalid order');
    const s=this.spec((await c.query('SELECT * FROM charts_demo_instruments WHERE symbol=$1',[b.symbol])).rows[0],Number(a.leverage),a);
    const values=await this.values(c,a),q=await this.quote(s),price=executionPrice(b.side,q),sl=b.sl??null,tp=b.tp??null,conversion=await this.conversion(s);
    try{validateVolume(b.volume,s);if(b.action==='market')validateProtection(b.side,executionPrice(b.side,q,true),sl,tp,s);}catch(e){throw new BadRequestException((e as Error).message);}
    if(a.stopout_active||(values.marginLevel!==null&&values.marginLevel<=50))throw new BadRequestException('Stop-out active');
    validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
    if(a.account_type==='challenge'){
     const reason=await this.challengeEntryReason(c,a,s,b.volume,Date.now());if(reason)throw new BadRequestException(reason);
     if(drawdownBreached(values.equity,a.challenge_threshold)){
      await this.observeChallengeEquity(c,a,'before_risk',values.equity,true);
      await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1 AND challenge_status IN ('in_progress','target_reached_pending_checks')",[id]);
      await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending'",[id,a.generation]);
      return {__challengeRiskRejected:true};
     }
     if(s.commissionPerLotPerSide!==0)throw new BadRequestException('Challenge commission configuration invalid');
     validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
    }
    const instrumentEnd=a.account_type==='challenge'?challengeInstrumentEnd((s as any).calendar,Date.now()):null;
    if(a.account_type==='challenge'&&(instrumentEnd===null||earlyCutoffDue(instrumentEnd,Date.now())))throw new BadRequestException('Instrument cutoff unavailable');
    const fee=s.commissionPerLotPerSide*b.volume;
    const spreadLoss=grossProfit(b.side,price,executionPrice(b.side,q,true),b.volume,s,conversion);
    if(values.freeMargin+spreadLoss-fee<margin((q.bid+q.ask)/2,b.volume,s,conversion))throw new BadRequestException('Insufficient margin');
    if(b.action==='pending'){
     if(!['limit','stop'].includes(b.kind)||typeof b.price!=='number'||!Number.isFinite(b.price)||b.price<=0||Math.abs(b.price/s.tickSize-Math.round(b.price/s.tickSize))>1e-7||pendingTriggered(b.side,b.kind,b.price,q))throw new BadRequestException('Invalid pending price');
     validateProtection(b.side,b.price,sl,tp,s);
     const o=(await c.query("INSERT INTO charts_demo_orders(account_id,request_key,symbol,side,kind,volume,requested_price,sl,tp,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending') RETURNING id",[id,b.requestKey,s.symbol,b.side,b.kind,b.volume,b.price,sl,tp])).rows[0];if(instrumentEnd!==null)await c.query('UPDATE charts_demo_orders SET instrument_cutoff_at=to_timestamp($2::double precision/1000) WHERE id=$1',[o.id,instrumentEnd]);result={orderId:o.id,status:'pending'};
    }else{
    const o=(await c.query("INSERT INTO charts_demo_orders(account_id,request_key,symbol,side,kind,volume,sl,tp,status) VALUES($1,$2,$3,$4,'market',$5,$6,$7,'filled') RETURNING id",[id,b.requestKey,s.symbol,b.side,b.volume,sl,tp])).rows[0];
    const p=(await c.query('INSERT INTO charts_demo_positions(account_id,order_id,symbol,side,volume,entry_price,sl,tp,execution_spec) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[id,o.id,s.symbol,b.side,b.volume,price,sl,tp,JSON.stringify(s)])).rows[0];
    if(instrumentEnd!==null)await c.query('UPDATE charts_demo_positions SET instrument_cutoff_at=to_timestamp($2::double precision/1000) WHERE id=$1',[p.id,instrumentEnd]);
    await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,commission) VALUES($1,$2,$3,$4,'in',$5,$6,$7)",[id,o.id,p.id,b.requestKey,b.volume,price,fee]);
    await this.ledger(c,id,b.requestKey+':fee','commission',-fee);result={orderId:o.id,positionId:p.id,price};}
   }else{
    if(typeof b.positionId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.positionId))throw new BadRequestException('Invalid position');
    const p=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND id=$2 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND closed_at IS NULL FOR UPDATE',[id,b.positionId])).rows[0];if(!p)throw new NotFoundException('Open position not found');
    const s=p.execution_spec as Instrument;if(!s)throw new ConflictException('Missing position specification');const q=await this.quote(s),price=executionPrice(p.side,q,true);
    if(b.action==='modify'){
     validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
     const sl=b.sl===undefined?p.sl===null?null:Number(p.sl):b.sl,tp=b.tp===undefined?p.tp===null?null:Number(p.tp):b.tp;
     try{validateProtection(p.side,price,sl,tp,s);}catch(e){throw new BadRequestException((e as Error).message);}
     await c.query('UPDATE charts_demo_positions SET sl=$3,tp=$4 WHERE account_id=$1 AND id=$2',[id,p.id,sl,tp]);result={positionId:p.id,sl,tp};
    }else{
     const volume=b.volume??Number(p.volume);if(typeof volume!=='number'||volume>Number(p.volume))throw new BadRequestException('Invalid close volume');try{validateVolume(volume,s);}catch(e){throw new BadRequestException((e as Error).message);}
     const conversion=await this.conversion(s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
     const realized=grossProfit(p.side,Number(p.entry_price),price,volume,s,conversion),fee=s.commissionPerLotPerSide*volume;
     await c.query('UPDATE charts_demo_positions SET volume=volume-$3,closed_at=CASE WHEN volume=$3 THEN clock_timestamp() END WHERE account_id=$1 AND id=$2',[id,p.id,volume]);
     await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,commission) VALUES($1,$2,$3,$4,'out',$5,$6,$7,$8)",[id,p.order_id,p.id,b.requestKey,volume,price,realized,fee]);
     await this.ledger(c,id,b.requestKey+':pnl','realized',realized);await this.ledger(c,id,b.requestKey+':fee','commission',-fee);result={positionId:p.id,price,volume,realized};
    }
   }
   if(a.account_type==='challenge'){
    await this.auditCurrentEquity(c,a,'after_risk');
    await c.query(`UPDATE charts_demo_accounts a SET challenge_status='breached' WHERE a.id=$1 AND a.challenge_status IN ('in_progress','target_reached_pending_checks') AND a.balance<=a.challenge_threshold AND NOT EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=a.id AND p.generation=a.generation AND p.closed_at IS NULL AND p.volume>0)`,[id]);
    await c.query(`UPDATE charts_demo_orders o SET status='canceled',rejection_reason='challenge_breached' FROM charts_demo_accounts a WHERE a.id=$1 AND a.challenge_status='breached' AND o.account_id=a.id AND o.generation=a.generation AND o.status='pending'`,[id]);
   }
   await c.query('INSERT INTO charts_demo_commands(account_id,request_key,payload,result) VALUES($1,$2,$3,$4)',[id,b.requestKey,payload,JSON.stringify(result)]);return result;
  });
  if(outcome?.__challengeRiskRejected===true)throw new BadRequestException('Challenge drawdown reached');
  return outcome;
  }catch(error){
   if(error instanceof BadRequestException || error instanceof ServiceUnavailableException){
    await this.db.query(`INSERT INTO charts_demo_rejections(account_id,request_key,action,reason) SELECT id,$3,$4,$5 FROM charts_demo_accounts WHERE id=$1 AND user_id=$2 ON CONFLICT(account_id,request_key) DO NOTHING`,[id,user,b.requestKey,b.action,error.message]);
   }throw error;
  }
 }
 async snapshot(user:string,id:string){
  return this.db.transaction(async c=>{
   await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY');
   const a=(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1 AND user_id=$2',[id,user])).rows[0];
   if(!a)throw new NotFoundException('Account not found');
   const positions=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 ORDER BY opened_at,id',[id,a.generation])).rows;
   const pendingOrders=(await c.query("SELECT * FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending' ORDER BY created_at,id",[id,a.generation])).rows;
   const account={id:a.id,account_type:a.account_type,currency:a.currency,timezone:a.timezone,starting_balance:a.starting_balance,balance:a.balance,leverage:a.leverage,rules:a.rules,generation:a.generation,created_at:a.created_at};
   const daily=a.account_type==='challenge'?(await c.query('SELECT GREATEST(COALESCE(MAX(net_profit),0),0) AS best, COALESCE(SUM(net_profit),0) AS recorded_net, COUNT(*) AS days FROM charts_demo_challenge_days WHERE account_id=$1',[id])).rows[0]:null;
   const coverage=daily?(await c.query(`SELECT COUNT(*)::int AS missing FROM generate_series(($2::timestamptz AT TIME ZONE 'America/New_York')::date,$3::date,interval '1 day') d WHERE EXTRACT(ISODOW FROM d)<=5 AND (($2::timestamptz AT TIME ZONE 'America/New_York') <= d::date+time '16:10') AND NOT EXISTS (SELECT 1 FROM charts_demo_challenge_days h WHERE h.account_id=$1 AND h.trading_day=d::date)`,[id,a.created_at,lastChallengeCutoff(Date.now())])).rows[0]:null;
   const executionConfigured=process.env.CHARTS_DEMO_EXECUTION_ENABLED==='true'&&process.env.CHARTS_DEMO_BACKGROUND_ENABLED==='true';
   const challengeEntryEnabled=Number(coverage?.missing??0)===0&&executionConfigured&&process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED==='true'&&['in_progress','target_reached_pending_checks'].includes(a.challenge_status)&&a.challenge_cutoff_exception===false&&a.stopout_active===false&&challengeSession(Date.now()).open&&!challengeClosingWindow(Date.now())&&challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage));
   const challenge=daily?{status:a.challenge_status,threshold:a.challenge_threshold,cutoffException:a.challenge_cutoff_exception,executionEnabled:challengeEntryEnabled,bestDay:daily.best,recordedNet:daily.recorded_net,recordedDays:Number(daily.days),recordedConsistencySatisfied:consistencySatisfied(daily.recorded_net,daily.best),historyReconciled:challengeHistoryReconciled(a.balance,a.starting_balance,daily.recorded_net),verificationComplete:a.challenge_status==='passed',rulesVerified:challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage)),missingEodDays:Number(coverage?.missing??0),verificationBlockers:challengeVerificationBlockers({missingDays:Number(coverage?.missing??0),reconciled:challengeHistoryReconciled(a.balance,a.starting_balance,daily.recorded_net),cutoffException:a.challenge_cutoff_exception!==false,positions:positions.length,pending:pendingOrders.length,consistency:consistencySatisfied(daily.recorded_net,daily.best),verified:a.challenge_status==='passed'}),cutoffDay:a.challenge_cutoff_day,session:challengeSession(Date.now()),profitTarget:a.rules?.target/100,maxExposure:a.rules?.standardContracts}:null;
   const passingCandidate=daily?challengePassingCandidate({status:a.challenge_status,missingDays:Number(coverage?.missing??-1),stopout:a.stopout_active,balance:a.balance,starting:a.starting_balance,targetCents:a.rules?.target,equity:a.balance,threshold:a.challenge_threshold,recordedNet:daily.recorded_net,bestDay:daily.best,openPositions:positions.length,pendingOrders:pendingOrders.length,cutoffException:a.challenge_cutoff_exception,historyVerified:false,rulesVerified:challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage))}):false;
   if(challenge){
    // Include interval boundaries: a short-lived position without any sample is a gap.
    const audit=(await c.query(`WITH intervals AS (
      SELECT id,opened_at,COALESCE(closed_at,statement_timestamp()) AS ended_at
      FROM charts_demo_positions WHERE account_id=$1 AND generation=$2
    ), samples AS (
      SELECT observed_at,equity,threshold FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2
    ), gaps AS (
      SELECT i.id FROM intervals i WHERE NOT EXISTS (SELECT 1 FROM samples s WHERE s.observed_at BETWEEN i.opened_at AND i.ended_at AND s.equity IS NOT NULL)
      OR EXISTS (SELECT 1 FROM (SELECT t,lag(t) OVER (ORDER BY t) AS previous FROM (
        SELECT i.opened_at AS t UNION ALL SELECT i.ended_at UNION ALL SELECT s.observed_at FROM samples s WHERE s.observed_at BETWEEN i.opened_at AND i.ended_at AND s.equity IS NOT NULL
      ) points) ordered WHERE t-previous>interval '10 seconds')
    ) SELECT (SELECT count(*) FROM intervals) AS positions,(SELECT count(*) FROM gaps) AS gaps,
      (SELECT count(*) FROM samples WHERE equity IS NULL) AS unavailable,
      (SELECT count(*) FROM samples WHERE equity<=threshold) AS breaches`,[id,a.generation])).rows[0];
    const equityCoverage=equityCoverageSummary(audit);
    Object.assign(challenge,{passingCandidate:passingCandidate&&equityCoverage.sampleCoverageComplete,equityCoverage,verificationBlockers:[...challenge.verificationBlockers,...equityAuditBlockers(equityCoverage)]});
   }
   const instruments=(await c.query('SELECT symbol,enabled,specification FROM charts_demo_instruments ORDER BY symbol')).rows.map(row=>{
    let reason:string|null=null;
    try{const spec=this.spec(row,Number(a.leverage),a) as any;if(!executionSessionOpen(spec,Date.now()))reason='Approved trading session unavailable';else if(!Array.isArray(spec.openStates)||!spec.openStates.length)reason='Provider market states not configured';else if(a.account_type==='challenge'&&!approvedExposure(row.specification))reason='Challenge exposure not approved';}catch(e){reason=(e as Error).message;}
    return {symbol:row.symbol,available:reason===null,reason};
   });
   const base={instruments,account,positions,pendingOrders,challenge,challengeEnrollmentEnabled:process.env.CHARTS_DEMO_CHALLENGE_ENROLLMENT_ENABLED==='true',executionEnabled:a.account_type==='practice'?executionConfigured:challengeEntryEnabled,riskReductionEnabled:process.env.CHARTS_DEMO_EXECUTION_ENABLED==='true'};
   try{const v=await this.values(c,a);return {...base,...v,margin:v.usedMargin,valuationAvailable:true,stopoutActive:a.stopout_active||(v.marginLevel!==null&&v.marginLevel<=50),marginWarning:v.marginLevel!==null&&v.marginLevel<=100};}
   catch{return {...base,balance:Number(a.balance),equity:null,usedMargin:null,margin:null,freeMargin:null,marginLevel:null,unrealizedProfit:null,valuationAvailable:false,stopoutActive:a.stopout_active,marginWarning:null};}
  });
 }

 /** Persist observed equity, not a claim of continuous market coverage. NULL denotes unavailable valuation. */
 private async observeChallengeEquity(c:PoolClient,a:any,phase:'before_risk'|'after_risk',equity:number|null,force=false){
  if(a.account_type!=='challenge'||a.challenge_threshold===null)return;
  // Flat, healthy accounts need no high-frequency samples. Preserve failures and threshold hits.
  if(!force&&equity!==null&&Number.isFinite(equity)&&!drawdownBreached(equity,a.challenge_threshold)){
   const active=(await c.query('SELECT EXISTS(SELECT 1 FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL) AS active',[a.id,a.generation])).rows[0];
   if(active?.active===false)return;
  }
  await c.query('INSERT INTO charts_demo_equity_observations(account_id,generation,phase,equity,threshold) VALUES($1,$2,$3,$4,$5)',[a.id,a.generation,phase,equity!==null&&Number.isFinite(equity)?equity:null,a.challenge_threshold]);
 }
 /** Sample committed command boundaries and cutoff boundaries under the account lock. */
 private async auditCurrentEquity(c:PoolClient,a:any,phase:'before_risk'|'after_risk'){
  const current=(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[a.id])).rows[0];
  if(!current||!['in_progress','target_reached_pending_checks'].includes(current.challenge_status)||current.challenge_threshold===null)return;
  let equity:number|null=null;
  try{const v=await this.values(c,current);if(Number.isFinite(v.equity))equity=v.equity;}catch{/* missing quote is not a breach */}
  await this.observeChallengeEquity(c,current,phase,equity,true);
  if(equity!==null&&drawdownBreached(equity,current.challenge_threshold)){
   await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1 AND challenge_status IN ('in_progress','target_reached_pending_checks')",[a.id]);
   await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending'",[a.id,current.generation]);
   a.challenge_status='breached';
  }
 }
 private async processAccount(id:string){await this.db.transaction(async c=>{
 const a=(await c.query("SELECT * FROM charts_demo_accounts WHERE id=$1 FOR UPDATE SKIP LOCKED",[id])).rows[0];if(!a)return;
 if(a.account_type==='challenge'){
  if(!['in_progress','target_reached_pending_checks','breached'].includes(a.challenge_status)||a.challenge_threshold===null)return;
  // Persisted observations are positive evidence of a threshold hit, even after restart.
  const observedBreach=(await c.query(`SELECT EXISTS(SELECT 1 FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2 AND equity<=threshold) AS breached`,[id,a.generation])).rows[0];
  if(observedBreach?.breached===true&&a.challenge_status!=='breached'){
   await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1",[id]);
   a.challenge_status='breached';
  }
  if(challengeClosingWindow(Date.now())||a.challenge_cutoff_exception){
   const active=(await c.query('SELECT EXISTS(SELECT 1 FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0) AS active',[id,a.generation])).rows[0];
   if(active?.active===true)await this.auditCurrentEquity(c,a,'before_risk');
  }
  await this.instrumentCutoff(c,a);
  Object.assign(a,(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[id])).rows[0]);
  await this.challengeCutoff(c,a);
  Object.assign(a,(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[id])).rows[0]);
  await this.detectHistoricalCutoff(c,a);
  Object.assign(a,(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[id])).rows[0]);
  await this.recordChallengeDay(c,a);
  Object.assign(a,(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[id])).rows[0]);
  if(a.challenge_status==='breached'){await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending'",[id,a.generation]);}
  else {
  let equity:number;
  try{equity=(await this.values(c,a)).equity;if(!Number.isFinite(equity))throw new Error('Invalid equity');}catch{await this.exception(c,id,id,'challenge_valuation_unavailable');equity=NaN;}
  await this.observeChallengeEquity(c,a,'before_risk',equity);
  if(Number.isFinite(equity)&&drawdownBreached(equity,a.challenge_threshold))await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1",[id]);
  else if(Number.isFinite(equity)&&challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage))) {
   const status=targetReached(a.balance,a.starting_balance,a.rules.target)?'target_reached_pending_checks':'in_progress';
   await c.query('UPDATE charts_demo_accounts SET challenge_status=$2 WHERE id=$1',[id,status]);
  }
  Object.assign(a,(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1',[id])).rows[0]);
  }
  if(a.challenge_status==='breached')await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending'",[id,a.generation]);
  if(await this.tryVerifiedPass(c,a))return;
  // Risk reduction remains available even while new challenge exposure is disabled.
 }
 if(!['practice','challenge'].includes(a.account_type))return;
 const positions=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 ORDER BY id',[id,a.generation])).rows;
 const close=async(p:any,q:Quote,s:Instrument,conversion:Conversion,reason:string)=>{validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);const price=executionPrice(p.side,q,true),volume=Number(p.volume),realized=grossProfit(p.side,Number(p.entry_price),price,volume,s,conversion),key='auto:'+p.id;await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=clock_timestamp() WHERE id=$1',[p.id]);await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason) VALUES($1,$2,$3,$4,'out',$5,$6,$7,$8)",[id,p.order_id,p.id,key,volume,price,realized,reason]);await this.ledger(c,id,key+':pnl','realized',realized);a.balance=(await c.query('SELECT balance FROM charts_demo_accounts WHERE id=$1',[id])).rows[0].balance;};
 for(const p of positions){const s=p.execution_spec as Instrument;let q:Quote,conversion:Conversion;try{q=await this.quote(s);conversion=await this.conversion(s);if(s.quoteCurrency==='JPY')grossProfit(p.side,Number(p.entry_price),executionPrice(p.side,q,true),Number(p.volume),s,conversion);}catch{await this.exception(c,id,p.id,'position_quote_unavailable');continue;}const reason=protectionTriggered(p.side,p.sl===null?null:Number(p.sl),p.tp===null?null:Number(p.tp),q);if(reason){try{validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);}catch{await this.exception(c,id,p.id,'protection_quote_expired');continue;}await close(p,q,s,conversion,reason);}}
 let values;try{values=await this.values(c,a);}catch{await this.exception(c,id,id,'valuation_unavailable');await this.observeChallengeEquity(c,a,'after_risk',null);if(!a.stopout_active)return;values=null;}
 while(values===null||(values.marginLevel!==null&&values.marginLevel<=50)){await c.query('UPDATE charts_demo_accounts SET stopout_active=true WHERE id=$1',[id]);const rows=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0',[id,a.generation])).rows;const candidates=[];for(const p of rows){try{const s=p.execution_spec as Instrument,q=await this.quote(s),conversion=await this.conversion(s),loss=grossProfit(p.side,Number(p.entry_price),executionPrice(p.side,q,true),Number(p.volume),s,conversion);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);if(loss<0)candidates.push({p,s,q,conversion,loss});}catch{await this.exception(c,id,p.id,'stopout_quote_unavailable');}}candidates.sort((x,y)=>x.loss-y.loss||x.p.id.localeCompare(y.p.id));let selected:typeof candidates[number]|undefined;for(const x of candidates){try{validateQuote(x.q,x.s,Date.now(),executionSessionOpen(x.s,Date.now()),(x.s as any).openStates??[]);grossProfit(x.p.side,Number(x.p.entry_price),executionPrice(x.p.side,x.q,true),Number(x.p.volume),x.s,x.conversion);selected=x;break;}catch{await this.exception(c,id,x.p.id,'stopout_quote_expired');}}if(!selected)return;await close(selected.p,selected.q,selected.s,selected.conversion,'stopout');try{values=await this.values(c,a);}catch{values=null;}}
 await c.query('UPDATE charts_demo_accounts SET stopout_active=false WHERE id=$1',[id]);
 await this.observeChallengeEquity(c,a,'after_risk',values?.equity??null);
 // Recheck after protective/stopout exits, before any pending order can increase exposure.
 if(a.account_type==='challenge'&&values&&drawdownBreached(values.equity,a.challenge_threshold)){
  await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1",[id]);
  await c.query("UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_breached' WHERE account_id=$1 AND generation=$2 AND status='pending'",[id,a.generation]);
  return;
 }
 if(a.account_type==='challenge'&&(process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='true'||a.challenge_cutoff_exception||!challengeSession(Date.now()).open||!['in_progress','target_reached_pending_checks'].includes(a.challenge_status)))return;
 a.stopout_active=false;
 const orders=(await c.query("SELECT * FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending' ORDER BY created_at,id",[id,a.generation])).rows;
 for(const o of orders){let s:Instrument,q:Quote,conversion:Conversion;try{s=this.spec((await c.query('SELECT * FROM charts_demo_instruments WHERE symbol=$1',[o.symbol])).rows[0],Number(a.leverage),a);q=await this.quote(s);conversion=await this.conversion(s);if(!pendingTriggered(o.side,o.kind,Number(o.requested_price),q))continue;values=await this.values(c,a);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);}catch{await this.exception(c,id,o.id,'pending_quote_unavailable');continue;}const volume=Number(o.volume);if(a.account_type==='challenge'){
 const reason=await this.challengeEntryReason(c,a,s,volume,Date.now());
 if(reason||s.commissionPerLotPerSide!==0||drawdownBreached(values.equity,a.challenge_threshold)){await c.query("UPDATE charts_demo_orders SET status='rejected',rejection_reason=$2 WHERE id=$1",[o.id,reason??'challenge_risk_check']);continue;}
 try{validateVolume(volume,s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);}catch{await this.exception(c,id,o.id,'pending_revalidation_failed');continue;}
 }const instrumentEnd=a.account_type==='challenge'?challengeInstrumentEnd((s as any).calendar,Date.now()):null;if(a.account_type==='challenge'&&(instrumentEnd===null||earlyCutoffDue(instrumentEnd,Date.now())||!o.instrument_cutoff_at||earlyCutoffDue(new Date(o.instrument_cutoff_at).getTime(),Date.now())))continue;const price=executionPrice(o.side,q),loss=grossProfit(o.side,price,executionPrice(o.side,q,true),volume,s,conversion);if((values.marginLevel!==null&&values.marginLevel<=50)||values.freeMargin+loss<margin((q.bid+q.ask)/2,volume,s,conversion)){await c.query("UPDATE charts_demo_orders SET status='rejected',rejection_reason='insufficient_margin' WHERE id=$1",[o.id]);continue;}const p=(await c.query('INSERT INTO charts_demo_positions(account_id,order_id,symbol,side,volume,entry_price,sl,tp,execution_spec) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[id,o.id,o.symbol,o.side,volume,price,o.sl,o.tp,JSON.stringify(s)])).rows[0];if(instrumentEnd!==null)await c.query('UPDATE charts_demo_positions SET instrument_cutoff_at=to_timestamp($2::double precision/1000) WHERE id=$1',[p.id,Math.min(instrumentEnd,new Date(o.instrument_cutoff_at).getTime())]);await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,reason) VALUES($1,$2,$3,$4,'in',$5,$6,'pending_trigger')",[id,o.id,p.id,'pending:'+o.id,volume,price]);await c.query("UPDATE charts_demo_orders SET status='filled' WHERE id=$1",[o.id]);if(a.account_type==='challenge'){await this.auditCurrentEquity(c,a,'after_risk');if(a.challenge_status==='breached')break;}}
 });}
 /** Called only under the account row lock, after EOD and drawdown checks. */
 private async tryVerifiedPass(c:PoolClient,a:any):Promise<boolean>{
  if(process.env.CHARTS_DEMO_VERIFIED_PASS_ENABLED!=='true'||process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='true'||a.challenge_status!=='target_reached_pending_checks'||a.challenge_cutoff_exception!==false||a.stopout_active!==false)return false;
  const r=(await c.query(`SELECT
   (SELECT count(*) FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL) AS positions,
   (SELECT count(*) FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending') AS pending,
   (SELECT COALESCE(sum(net_profit),0) FROM charts_demo_challenge_days WHERE account_id=$1) AS net,
   (SELECT GREATEST(COALESCE(max(net_profit),0),0) FROM charts_demo_challenge_days WHERE account_id=$1) AS best,
   (SELECT count(*) FROM generate_series(($3::timestamptz AT TIME ZONE 'America/New_York')::date,$4::date,interval '1 day') AS g(d) WHERE extract(isodow FROM d)<=5 AND ($3::timestamptz AT TIME ZONE 'America/New_York')<=d::date+time '16:10' AND NOT EXISTS(SELECT 1 FROM charts_demo_challenge_days h WHERE h.account_id=$1 AND h.trading_day=d::date)) AS missing,
   EXISTS(SELECT 1 FROM charts_demo_equity_observations WHERE account_id=$1 AND generation=$2 AND equity<=threshold) AS breach`,[a.id,a.generation,a.created_at,lastChallengeCutoff(Date.now())])).rows[0];
  if(!r||r.breach!==false)return false;
  const earlyUnresolved=(await c.query(`SELECT EXISTS(SELECT 1 FROM (
   SELECT instrument_cutoff_at AS deadline FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND instrument_cutoff_at<clock_timestamp() AND (closed_at IS NULL OR closed_at>instrument_cutoff_at)
   UNION ALL SELECT instrument_cutoff_at FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND kind IN ('limit','stop') AND instrument_cutoff_at<clock_timestamp() AND (terminal_at IS NULL OR terminal_at>instrument_cutoff_at)
   ) e WHERE NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE x.account_id=$1 AND x.generation=$2 AND x.session_date=((e.deadline-interval '1 millisecond') AT TIME ZONE 'America/New_York')::date + CASE WHEN ((e.deadline-interval '1 millisecond') AT TIME ZONE 'America/New_York')::time>=time '18:00' THEN 1 ELSE 0 END)) AS pending`,[a.id,a.generation])).rows[0];
  if(earlyUnresolved?.pending!==false)return false;
  const unresolved=(await c.query(`SELECT EXISTS(SELECT 1 FROM charts_demo_cutoff_reviews r WHERE r.account_id=$1 AND r.generation=$2 AND NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE (x.account_id,x.generation,x.session_date)=(r.account_id,r.generation,r.session_date))) AS pending`,[a.id,a.generation])).rows[0];
  if(unresolved?.pending!==false)return false;
  // Missing samples must be covered by independent evidence bound to the full audit revision.
  const input={status:a.challenge_status,missingDays:Number(r.missing),stopout:a.stopout_active,balance:a.balance,starting:a.starting_balance,targetCents:a.rules?.target,equity:a.balance,threshold:a.challenge_threshold,recordedNet:r.net,bestDay:r.best,openPositions:Number(r.positions),pendingOrders:Number(r.pending),cutoffException:a.challenge_cutoff_exception,historyVerified:false,rulesVerified:challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage))};
  if(!challengePassingCandidate(input))return false;
  const revision=(await c.query('SELECT charts_demo_pass_revision($1) AS revision',[a.id])).rows[0]?.revision;
  if(typeof revision!=='string'||! /^[a-f0-9]{64}$/.test(revision))return false;
  const review=(await c.query(`SELECT decision,revision,created_at FROM charts_demo_verification_decisions WHERE account_id=$1 AND generation=$2 ORDER BY id DESC LIMIT 1`,[a.id,a.generation])).rows[0];
  if(review?.decision==='hold')return false;
  const queued=(await c.query('SELECT EXISTS(SELECT 1 FROM charts_demo_verification_queue WHERE account_id=$1 AND generation=$2 AND revision=$3) AS pending',[a.id,a.generation,revision])).rows[0];
  if(queued?.pending!==false && (review?.decision!=='release_for_reverification'||review.revision!==revision))return false;
  const evidence=(await c.query('SELECT * FROM charts_demo_pass_evidence WHERE account_id=$1 AND generation=$2 AND revision=$3 AND issued_at<=clock_timestamp() AND expires_at>clock_timestamp() FOR UPDATE',[a.id,a.generation,revision])).rows[0]??null;
  if(!storedPassAllowed(input,revision,evidence))return false;
  if(review?.decision==='release_for_reverification' && !(Date.parse(evidence.issued_at)>Date.parse(review.created_at)))return false;
  const changed=await c.query("UPDATE charts_demo_accounts SET challenge_status='passed' WHERE id=$1 AND challenge_status='target_reached_pending_checks'",[a.id]);
  if(changed.rowCount!==1)return false;
  const consumed=await c.query('UPDATE charts_demo_pass_evidence SET consumed_at=clock_timestamp() WHERE account_id=$1 AND generation=$2 AND revision=$3 AND consumed_at IS NULL AND issued_at<=clock_timestamp() AND expires_at>clock_timestamp()',[a.id,a.generation,revision]);
  if(consumed.rowCount!==1)throw new Error('Passing evidence consumption failed; rollback required');
  return true;
 }
 /** Detect historical late exits/cancellations even when another command flattened the account. */
 private async detectHistoricalCutoff(c:PoolClient,a:any){
  const r=(await c.query(`SELECT MIN(d::date)::text AS day FROM generate_series(
   ($2::timestamptz AT TIME ZONE 'America/New_York')::date,$3::date,interval '1 day') AS g(d)
   CROSS JOIN LATERAL (SELECT (d::date+time '16:10') AT TIME ZONE 'America/New_York' AS cutoff) t
   WHERE EXTRACT(ISODOW FROM d)<=5 AND NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE x.account_id=$1 AND x.generation=$4 AND x.session_date=d::date) AND (
    EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=$1 AND p.generation=$4 AND p.opened_at<=t.cutoff AND (p.closed_at IS NULL OR p.closed_at>LEAST(t.cutoff,COALESCE(p.instrument_cutoff_at,t.cutoff)))) OR
    EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=$1 AND o.generation=$4 AND o.kind IN ('limit','stop') AND o.created_at<=t.cutoff AND (o.terminal_at IS NULL OR o.terminal_at>LEAST(t.cutoff,COALESCE(o.instrument_cutoff_at,t.cutoff)))))`,[a.id,a.created_at,lastChallengeCutoff(Date.now()),a.generation])).rows[0];
  if(r?.day){await c.query(`INSERT INTO charts_demo_cutoff_reviews(account_id,generation,session_date,cutoff_at) VALUES($1,$2,$3::date,($3::date+time '16:10') AT TIME ZONE 'America/New_York') ON CONFLICT DO NOTHING`,[a.id,a.generation,r.day]);await c.query(`UPDATE charts_demo_accounts SET challenge_cutoff_exception=true,challenge_cutoff_day=LEAST(COALESCE(challenge_cutoff_day,$2::date),$2::date) WHERE id=$1`,[a.id,r.day]);}
  else if(a.challenge_cutoff_exception===true){
   const review=(await c.query("SELECT EXISTS(SELECT 1 FROM charts_demo_cutoff_reviews r WHERE account_id=$1 AND generation=$2 AND NOT EXISTS(SELECT 1 FROM charts_demo_cutoff_resolutions x WHERE (x.account_id,x.generation,x.session_date)=(r.account_id,r.generation,r.session_date))) AS pending",[a.id,a.generation])).rows[0];
   if(review?.pending!==false)return;
   // Only clear a false-positive flag after its cutoff has elapsed and the full historical scan proves flatness.
   const state=(await c.query(`SELECT to_char(challenge_cutoff_day,'YYYY-MM-DD') AS day,
    EXISTS(SELECT 1 FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL) AS open,
    EXISTS(SELECT 1 FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending') AS pending
    FROM charts_demo_accounts WHERE id=$1`,[a.id,a.generation])).rows[0];
   if(canResolveCutoffFlag({flaggedDay:state?.day,lastCompletedDay:lastChallengeCutoff(Date.now()),historicalViolation:r?.day,open:state?.open,pending:state?.pending})){
    await this.exception(c,a.id,a.id,'challenge_cutoff_false_positive_resolved');
    await c.query('UPDATE charts_demo_accounts SET challenge_cutoff_exception=false,challenge_cutoff_day=NULL WHERE id=$1',[a.id]);
   }
  }
 }
 /** Record only a provably flat completed session; unresolved or late fills require review. */
 private async recordChallengeDay(c:PoolClient,a:any){
  if(a.challenge_status==='breached'||!challengePlanVerified(a.rules,a.starting_balance,Number(a.leverage)))return;
  const last=lastChallengeCutoff(Date.now());
  // Recover only sessions whose historical flatness and ledger can be proven.
  const days=(await c.query(`SELECT to_char(d,'YYYY-MM-DD') AS day FROM generate_series(
    COALESCE((SELECT MAX(trading_day)+1 FROM charts_demo_challenge_days WHERE account_id=$1),
    ($2::timestamptz AT TIME ZONE 'America/New_York')::date), $3::date, interval '1 day') d
    WHERE EXTRACT(ISODOW FROM d)<=5 ORDER BY d LIMIT 30`,[a.id,a.created_at,last])).rows;
  const earlierGap=(await c.query(`SELECT EXISTS(SELECT 1 FROM generate_series(($2::timestamptz AT TIME ZONE 'America/New_York')::date,(SELECT MAX(trading_day) FROM charts_demo_challenge_days WHERE account_id=$1),interval '1 day') AS g(d)
   WHERE EXTRACT(ISODOW FROM d)<=5 AND ($2::timestamptz AT TIME ZONE 'America/New_York')<=d::date+time '16:10'
   AND NOT EXISTS(SELECT 1 FROM charts_demo_challenge_days h WHERE h.account_id=$1 AND h.trading_day=d::date)) AS missing`,[a.id,a.created_at])).rows[0];
  if(earlierGap?.missing!==false){await this.exception(c,a.id,a.id,'challenge_eod_sequence_gap');return;}
  let previous=a.challenge_threshold;
  let previousBalance=(await c.query("SELECT closing_balance FROM charts_demo_challenge_days WHERE account_id=$1 ORDER BY trading_day DESC LIMIT 1",[a.id])).rows[0]?.closing_balance??a.starting_balance;
  for(const {day} of days){
   const r=(await c.query(`SELECT
    a.created_at <= (($2::date+time '16:10') AT TIME ZONE 'America/New_York') AS existed,
    a.balance-COALESCE((SELECT SUM(l.amount) FROM charts_demo_ledger l WHERE l.account_id=a.id AND l.generation=a.generation AND (l.assigned_session_date>$2::date OR (l.assigned_session_date IS NULL AND l.occurred_at > (($2::date+time '16:10') AT TIME ZONE 'America/New_York')))),0) AS closing,
    EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=a.id AND p.generation=a.generation AND p.opened_at <= (($2::date+time '16:10') AT TIME ZONE 'America/New_York') AND (p.closed_at IS NULL OR p.closed_at > (($2::date+time '16:10') AT TIME ZONE 'America/New_York'))) AS unsafe,
    EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=a.id AND o.generation=a.generation AND o.kind IN ('limit','stop') AND o.created_at <= (($2::date+time '16:10') AT TIME ZONE 'America/New_York') AND (o.terminal_at IS NULL OR o.terminal_at > (($2::date+time '16:10') AT TIME ZONE 'America/New_York'))) AS pending,
    (SELECT COALESCE(SUM(e.realized-e.commission-e.swap),0) FROM charts_demo_executions e WHERE e.account_id=a.id AND e.generation=a.generation AND (e.assigned_session_date=$2::date OR (e.assigned_session_date IS NULL AND e.executed_at BETWEEN ((($2::date-1)+time '18:00') AT TIME ZONE 'America/New_York') AND (($2::date+time '16:10') AT TIME ZONE 'America/New_York')))) AS net
    ,(SELECT COALESCE(SUM(l.amount),0) FROM charts_demo_ledger l WHERE l.account_id=a.id AND l.generation=a.generation AND l.kind IN ('realized','commission','swap') AND (l.assigned_session_date=$2::date OR (l.assigned_session_date IS NULL AND l.occurred_at BETWEEN ((($2::date-1)+time '18:00') AT TIME ZONE 'America/New_York') AND (($2::date+time '16:10') AT TIME ZONE 'America/New_York')))) AS ledger_net
    FROM charts_demo_accounts a WHERE a.id=$1`,[a.id,day])).rows[0];
   if(!r.existed)continue;
   const provisional=(await c.query("SELECT EXISTS(SELECT 1 FROM charts_demo_cutoff_reviews WHERE account_id=$1 AND generation=$2 AND session_date=$3::date) AS pending",[a.id,a.generation,day])).rows[0];
   if(provisional?.pending!==false||r.unsafe||r.pending){await this.exception(c,a.id,a.id,'challenge_eod_recovery_unverified');break;}
   if(!challengeDayReconciled(previousBalance,r.closing,r.net,r.ledger_net)){await this.exception(c,a.id,a.id,'challenge_eod_ledger_mismatch');break;}
   const threshold=eodThreshold(a.starting_balance,a.rules.allowance,previous,r.closing);
   await c.query('INSERT INTO charts_demo_challenge_days(account_id,trading_day,closing_balance,net_profit,threshold) VALUES($1,$2,$3,$4,$5) ON CONFLICT(account_id,trading_day) DO NOTHING',[a.id,day,r.closing,r.net,threshold]);
   await c.query('UPDATE charts_demo_accounts SET challenge_threshold=$2 WHERE id=$1',[a.id,threshold]);
   previous=threshold;
   previousBalance=r.closing;
   if(drawdownBreached(r.closing,threshold)){await c.query("UPDATE charts_demo_accounts SET challenge_status='breached' WHERE id=$1",[a.id]);break;}
  }
 }
 /** Instrument-specific close window; late exposure enters the existing review flow. */
 private async instrumentCutoff(c:PoolClient,a:any){
  const now=Date.now(), id=a.id;
  const rows=(await c.query(`SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 AND instrument_cutoff_at<=clock_timestamp()+interval '10 seconds' ORDER BY instrument_cutoff_at,id`,[id,a.generation])).rows;
  const orders=(await c.query(`UPDATE charts_demo_orders SET status='canceled',rejection_reason='instrument_cutoff' WHERE account_id=$1 AND generation=$2 AND status='pending' AND instrument_cutoff_at<=clock_timestamp()+interval '10 seconds' RETURNING id,instrument_cutoff_at`,[id,a.generation])).rows;
  const mark=async(end:number)=>{const day=challengeSession(end-1).tradingDay;await c.query(`INSERT INTO charts_demo_cutoff_reviews(account_id,generation,session_date,cutoff_at) VALUES($1,$2,$3::date,($3::date+time '16:10') AT TIME ZONE 'America/New_York') ON CONFLICT DO NOTHING`,[id,a.generation,day]);await c.query(`UPDATE charts_demo_accounts SET challenge_cutoff_exception=true,challenge_cutoff_day=LEAST(COALESCE(challenge_cutoff_day,$2::date),$2::date) WHERE id=$1`,[id,day]);};
  if(rows.length)await this.auditCurrentEquity(c,a,'before_risk');
  for(const o of orders){const end=new Date(o.instrument_cutoff_at).getTime();if(now>=end)await mark(end);}
  for(const p of rows){const end=new Date(p.instrument_cutoff_at).getTime(),day=challengeSession(end-1).tradingDay,s=p.execution_spec as Instrument;let price:number,realized:number;
   try{const q=await this.quote(s),conversion=await this.conversion(s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);price=executionPrice(p.side,q,true);realized=grossProfit(p.side,Number(p.entry_price),price,Number(p.volume),s,conversion);if(!Number.isFinite(realized))throw new Error('Invalid P/L');}catch{if(Date.now()>=end)await mark(end);await this.exception(c,id,p.id,'instrument_cutoff_quote_unavailable');continue;}
   if(Date.now()>=end)await mark(end);
   const key='cutoff:'+p.id;
   await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=clock_timestamp() WHERE account_id=$1 AND id=$2',[id,p.id]);
   await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason,assigned_session_date) VALUES($1,$2,$3,$4,'out',$5,$6,$7,'instrument_cutoff',$8::date)",[id,p.order_id,p.id,key,p.volume,price,realized,day]);
   await this.ledger(c,id,key+':pnl','realized',realized);
   await c.query('UPDATE charts_demo_ledger SET assigned_session_date=$3::date WHERE account_id=$1 AND event_key=$2',[id,key+':pnl',day]);
  }
 }
 /** Recover missed scheduled cutoffs under the same account row lock. */
 private async challengeCutoff(c:PoolClient,a:any){
  const id=a.id, now=Date.now(), closing=challengeClosingWindow(now), day=a.challenge_cutoff_day ? String(a.challenge_cutoff_day instanceof Date ? a.challenge_cutoff_day.toISOString().slice(0,10) : a.challenge_cutoff_day).slice(0,10) : closing?challengeSession(now).tradingDay:lastChallengeCutoff(now);
  const rows=(await c.query(`SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 AND (opened_at AT TIME ZONE 'America/New_York') <= ($3::date + time '16:10') ORDER BY id`,[id,a.generation,day])).rows;
  const canceled=await c.query(`UPDATE charts_demo_orders SET status='canceled',rejection_reason='challenge_cutoff' WHERE account_id=$1 AND generation=$2 AND status='pending' AND (created_at AT TIME ZONE 'America/New_York') <= ($3::date + time '16:10')`,[id,a.generation,day]);
  const markLate=async()=>{await c.query(`INSERT INTO charts_demo_cutoff_reviews(account_id,generation,session_date,cutoff_at) VALUES($1,$2,$3,($3::date+time '16:10') AT TIME ZONE 'America/New_York') ON CONFLICT DO NOTHING`,[id,a.generation,day]);await c.query('UPDATE charts_demo_accounts SET challenge_cutoff_exception=true,challenge_cutoff_day=COALESCE(challenge_cutoff_day,$2::date) WHERE id=$1',[id,day]);};
  if(cutoffNeedsReview({closing,cutoffElapsed:lastChallengeCutoff(Date.now())===day,openPositions:rows.length,canceledOrders:canceled.rowCount??0}))await markLate();
  if(!rows.length)return;
  for(const p of rows){
   const s=p.execution_spec as Instrument;let price:number,realized:number;
   try{const q=await this.quote(s),conversion=await this.conversion(s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);price=executionPrice(p.side,q,true);realized=grossProfit(p.side,Number(p.entry_price),price,Number(p.volume),s,conversion);if(!Number.isFinite(realized))throw new Error('Invalid P/L');}
   catch{await this.exception(c,id,p.id,'challenge_cutoff_quote_unavailable');continue;}
   const key='cutoff:'+p.id;
   await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=clock_timestamp() WHERE account_id=$1 AND id=$2',[id,p.id]);
   await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason,assigned_session_date) VALUES($1,$2,$3,$4,'out',$5,$6,$7,'challenge_cutoff',$8::date)",[id,p.order_id,p.id,key,p.volume,price,realized,day]);
   await this.ledger(c,id,key+':pnl','realized',realized);
   await c.query('UPDATE charts_demo_ledger SET assigned_session_date=$3::date WHERE account_id=$1 AND event_key=$2',[id,key+':pnl',day]);
   if(!closing||lastChallengeCutoff(Date.now())===day)await markLate();
  }
 }
 private async exception(c:PoolClient,id:string,subject:string,reason:string){await c.query('INSERT INTO charts_demo_processing_exceptions(account_id,subject,reason) VALUES($1,$2,$3) ON CONFLICT(account_id,subject,reason) DO UPDATE SET last_seen=now(),occurrences=charts_demo_processing_exceptions.occurrences+1',[id,subject,reason]);}
 private async ledger(c:PoolClient,id:string,key:string,kind:string,amount:number){if(!Number.isFinite(amount))throw new BadRequestException('Invalid amount');const rounded=Decimal.of(amount).fixed();await c.query('INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,$2,$3,$4)',[id,key,kind,rounded]);await c.query('UPDATE charts_demo_accounts SET balance=balance+$2::numeric WHERE id=$1',[id,rounded]);}
}
