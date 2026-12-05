import { Decimal } from './charts-demo-decimal';
import { Injectable, BadRequestException, NotFoundException, ConflictException, ServiceUnavailableException, OnModuleInit, OnModuleDestroy, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { fetchDemoQuotes, fetchValuationQuote } from './charts-demo-feed';
import { validateQuote, validateVolume, validateProtection, executionPrice, accountValues, grossProfit, margin, Instrument, Quote, Conversion, pendingTriggered, protectionTriggered } from './charts-demo-execution';
import { PoolClient } from 'pg';
import { practiceLiveSpec, executionSessionOpen, isPracticePilot, validatePilotSnapshot } from './charts-demo-practice-live';

// Execution remains gated by approved instrument and session settings.
@Injectable()
export class ChartsDemoTradingService implements OnModuleInit, OnModuleDestroy {
 private timer?: ReturnType<typeof setInterval>; private busy=false; private readonly logger=new Logger(ChartsDemoTradingService.name);
 onModuleInit(){if(process.env.CHARTS_DEMO_BACKGROUND_ENABLED==='true')this.timer=setInterval(()=>void this.sweep(),2000);}
 onModuleDestroy(){if(this.timer)clearInterval(this.timer);}
 private async sweep(){if(this.busy||process.env.CHARTS_DEMO_EXECUTION_ENABLED!=='true')return;this.busy=true;try{const rows=(await this.db.query("SELECT id FROM charts_demo_accounts a WHERE account_type='practice' AND (EXISTS(SELECT 1 FROM charts_demo_positions p WHERE p.account_id=a.id AND p.generation=a.generation AND p.closed_at IS NULL) OR EXISTS(SELECT 1 FROM charts_demo_orders o WHERE o.account_id=a.id AND o.generation=a.generation AND o.status='pending')) ORDER BY id")).rows;for(let i=0;i<rows.length;i+=4){await Promise.all(rows.slice(i,i+4).map(async a=>{try{await this.processAccount(a.id);}catch(e){this.logger.warn(`Demo processing failed for ${a.id}`);}}));}}catch(e){this.logger.error('Demo sweep failed');}finally{this.busy=false;}}
 constructor(private readonly db:DatabaseService){}
 private spec(row:any, account:any):Instrument {
  try {const pilot=practiceLiveSpec(row,account,process.env);if(pilot)return pilot;}catch(e){throw new BadRequestException((e as Error).message);}
  const leverage=Number(account.leverage);
  if (!row?.enabled || row.specification?.approved!==true || row.specification?.swapPolicy!=='none' || row.specification?.sessionPolicy!=='provider-confirmed') throw new BadRequestException('Instrument settings not approved');
  return {...row.specification,symbol:row.symbol,enabled:true,leverage,minVolume:0.01,maxVolume:100,volumeStep:0.01,maxQuoteAgeMs:10000};
 }
 private async quote(s:Instrument):Promise<Quote>{
  try {const row=(await this.db.query('SELECT symbol,enabled,specification FROM charts_demo_instruments WHERE symbol=$1',[s.symbol])).rows[0]; if(isPracticePilot(s)){validatePilotSnapshot(row,s);}else{if(!row?.enabled || row.specification?.approved!==true || row.specification?.sessionPolicy!=='provider-confirmed') throw new Error('Instrument unavailable'); (s as any).calendar=row.specification.calendar; (s as any).openStates=row.specification.openStates;} const q=(await fetchDemoQuotes([s.symbol]))[0]; validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);return q;} catch(e) {const reason=e instanceof Error?e.message:'Unknown quote error';this.logger.warn(`Demo quote ${s.symbol}: ${reason}`);throw new ServiceUnavailableException(reason==='Market closed'?'Market closed':reason==='Trading session unavailable'?'Trading session unavailable':reason==='Stale or unverified quote'?'Stale or unverified quote':'Executable quote unavailable');}
 }
 private async conversion(s:Instrument):Promise<Conversion>{
  if(s.quoteCurrency!=='JPY')return {};
  try {const q=(await fetchDemoQuotes(['USDJPY']))[0];if(!q)throw new Error('Missing conversion');return {usdJpy:q};}catch{throw new ServiceUnavailableException('Currency conversion unavailable');}
 }
 private async values(c:PoolClient,a:any){
  const rows=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND closed_at IS NULL AND volume>0',[a.id])).rows;
  const positions=await Promise.all(rows.map(async p=>{const instrument=p.execution_spec as Instrument;if(!instrument)throw new ConflictException('Missing position specification');return {side:p.side,entry:Number(p.entry_price),volume:Number(p.volume),instrument,quote:await this.quote(instrument),conversion:await this.conversion(instrument)};}));
  const now=Date.now();for(const p of positions)validateQuote(p.quote,p.instrument,now,executionSessionOpen(p.instrument,now),(p.instrument as any).openStates??[]);const totals=accountValues(Number(a.balance),positions,now);
  const positionValues=positions.map((p,i)=>({id:rows[i].id,currentPrice:executionPrice(p.side,p.quote,true),unrealizedProfit:grossProfit(p.side,p.entry,executionPrice(p.side,p.quote,true),p.volume,p.instrument,p.conversion,now),usedMargin:margin((p.quote.bid+p.quote.ask)/2,p.volume,p.instrument,p.conversion,now),quoteTimestamp:new Date(p.quote.timestamp).toISOString()}));
  return {...totals,positionValues};
 }
 // Read-only indicative valuation. Never used for orders, margin checks or stop-out.
 private async indicativeValues(rows:any[],balance:number){
  const positionValues=await Promise.all(rows.map(async p=>{
   try{const s=p.execution_spec as Instrument,q=await fetchValuationQuote(s.symbol),conversion:Conversion=s.quoteCurrency==='JPY'?{usdJpy:s.symbol==='USDJPY'?q:await fetchValuationQuote('USDJPY')}:{};
    const rate=conversion.usdJpy;
    // The conversion primitive checks freshness relative to its observation time.
    // Both observations were independently age-checked by fetchValuationQuote.
    const at=rate?.timestamp??q.timestamp;
    const displayConversion=rate?{usdJpy:{...rate,stale:false}}:conversion;
    const currentPrice=executionPrice(p.side,q,true),volume=Number(p.volume);
    return {id:p.id,currentPrice,unrealizedProfit:grossProfit(p.side,Number(p.entry_price),currentPrice,volume,s,displayConversion,at),usedMargin:margin((q.bid+q.ask)/2,volume,s,displayConversion,at),quoteTimestamp:new Date(q.timestamp).toISOString(),conversionTimestamp:rate?new Date(rate.timestamp).toISOString():null,indicative:true};
   }catch{return null;}
  }));
  const available=positionValues.filter((p):p is NonNullable<typeof p>=>p!==null);
  const complete=available.length===rows.length;
  const profit=available.reduce((sum,p)=>sum+p.unrealizedProfit,0),used=available.reduce((sum,p)=>sum+p.usedMargin,0);
  return {positionValues:available,indicativeValuation:complete?{equity:balance+profit,unrealizedProfit:profit,usedMargin:used,freeMargin:balance+profit-used}:null};
 }
 async command(user:string,id:string,b:any){
  if(process.env.CHARTS_DEMO_EXECUTION_ENABLED!=='true')throw new ServiceUnavailableException('Simulation disabled');
  if(typeof b?.requestKey!=='string'||! /^[A-Za-z0-9_-]{16,100}$/.test(b.requestKey))throw new BadRequestException('Invalid request key');
  if(!['market','close','modify','pending','cancel','bulkClose'].includes(b.action))throw new BadRequestException('Unsupported action');
  const payload=JSON.stringify(b);
  try{return await this.db.transaction(async c=>{
   const a=(await c.query('SELECT * FROM charts_demo_accounts WHERE id=$1 AND user_id=$2 FOR UPDATE',[id,user])).rows[0];
   if(!a)throw new NotFoundException('Account not found');
   const old=(await c.query('SELECT result,payload=$3::jsonb AS same FROM charts_demo_commands WHERE account_id=$1 AND request_key=$2',[id,b.requestKey,payload])).rows[0];
   if(old){if(!old.same)throw new ConflictException('Request key reused');return old.result;}
   if(a.account_type!=='practice')throw new BadRequestException('Challenge execution not enabled');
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
     await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=now() WHERE account_id=$1 AND id=$2',[id,p.id]);
     await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason) VALUES($1,$2,$3,$4,'out',$5,$6,$7,'bulk_close')",[id,p.order_id,p.id,key,volume,price,realized]);
     await this.ledger(c,id,key+':pnl','realized',realized);closed.push({positionId:p.id,price,volume,realized});
    }
    result={closed,skipped};
   }else if(b.action==='cancel'){
    const o=(await c.query("UPDATE charts_demo_orders SET status='canceled' WHERE account_id=$1 AND id=$2 AND generation=$3 AND status='pending' RETURNING id",[id,b.orderId,a.generation])).rows[0];if(!o)throw new NotFoundException('Pending order not found');result={orderId:o.id,status:'canceled'};
   }else if(b.action==='market'||b.action==='pending'){
    if(!['buy','sell'].includes(b.side)||typeof b.volume!=='number'||typeof b.symbol!=='string')throw new BadRequestException('Invalid order');
    const s=this.spec((await c.query('SELECT * FROM charts_demo_instruments WHERE symbol=$1',[b.symbol])).rows[0],a);
    const values=await this.values(c,a),q=await this.quote(s),price=executionPrice(b.side,q),sl=b.sl??null,tp=b.tp??null,conversion=await this.conversion(s);
    try{validateVolume(b.volume,s);if(b.action==='market')validateProtection(b.side,executionPrice(b.side,q,true),sl,tp,s);}catch(e){throw new BadRequestException((e as Error).message);}
    if(a.stopout_active||(values.marginLevel!==null&&values.marginLevel<=50))throw new BadRequestException('Stop-out active');
    validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
    const fee=s.commissionPerLotPerSide*b.volume;
    const spreadLoss=grossProfit(b.side,price,executionPrice(b.side,q,true),b.volume,s,conversion);
    if(values.freeMargin+spreadLoss-fee<margin((q.bid+q.ask)/2,b.volume,s,conversion))throw new BadRequestException('Insufficient margin');
    if(b.action==='pending'){
     if(!['limit','stop'].includes(b.kind)||typeof b.price!=='number'||!Number.isFinite(b.price)||b.price<=0||Math.abs(b.price/s.tickSize-Math.round(b.price/s.tickSize))>1e-7||pendingTriggered(b.side,b.kind,b.price,q))throw new BadRequestException('Invalid pending price');
     validateProtection(b.side,b.price,sl,tp,s);
     const o=(await c.query("INSERT INTO charts_demo_orders(account_id,request_key,symbol,side,kind,volume,requested_price,sl,tp,status) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,'pending') RETURNING id",[id,b.requestKey,s.symbol,b.side,b.kind,b.volume,b.price,sl,tp])).rows[0];result={orderId:o.id,status:'pending'};
    }else{
    const o=(await c.query("INSERT INTO charts_demo_orders(account_id,request_key,symbol,side,kind,volume,sl,tp,status) VALUES($1,$2,$3,$4,'market',$5,$6,$7,'filled') RETURNING id",[id,b.requestKey,s.symbol,b.side,b.volume,sl,tp])).rows[0];
    const p=(await c.query('INSERT INTO charts_demo_positions(account_id,order_id,symbol,side,volume,entry_price,sl,tp,execution_spec) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[id,o.id,s.symbol,b.side,b.volume,price,sl,tp,JSON.stringify(s)])).rows[0];
    await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,commission) VALUES($1,$2,$3,$4,'in',$5,$6,$7)",[id,o.id,p.id,b.requestKey,b.volume,price,fee]);
    await this.ledger(c,id,b.requestKey+':fee','commission',-fee);result={orderId:o.id,positionId:p.id,price};}
   }else{
    if(typeof b.positionId!=='string'||! /^[0-9a-f-]{36}$/i.test(b.positionId))throw new BadRequestException('Invalid position');
    const p=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND id=$2 AND generation=(SELECT generation FROM charts_demo_accounts WHERE id=$1) AND closed_at IS NULL FOR UPDATE',[id,b.positionId])).rows[0];if(!p)throw new NotFoundException('Open position not found');
    const s=p.execution_spec as Instrument;if(!s)throw new ConflictException('Missing position specification');const q=await this.quote(s),price=executionPrice(p.side,q,true);
    if(b.action==='modify'){
     const sl=b.sl===undefined?p.sl===null?null:Number(p.sl):b.sl,tp=b.tp===undefined?p.tp===null?null:Number(p.tp):b.tp;
     try{validateProtection(p.side,price,sl,tp,s);}catch(e){throw new BadRequestException((e as Error).message);}
     await c.query('UPDATE charts_demo_positions SET sl=$3,tp=$4 WHERE account_id=$1 AND id=$2',[id,p.id,sl,tp]);result={positionId:p.id,sl,tp};
    }else{
     const volume=b.volume??Number(p.volume);if(typeof volume!=='number'||volume>Number(p.volume))throw new BadRequestException('Invalid close volume');try{validateVolume(volume,s);}catch(e){throw new BadRequestException((e as Error).message);}
     const conversion=await this.conversion(s);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);
     const realized=grossProfit(p.side,Number(p.entry_price),price,volume,s,conversion),fee=s.commissionPerLotPerSide*volume;
     await c.query('UPDATE charts_demo_positions SET volume=volume-$3,closed_at=CASE WHEN volume=$3 THEN now() ELSE NULL END WHERE account_id=$1 AND id=$2',[id,p.id,volume]);
     await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,commission) VALUES($1,$2,$3,$4,'out',$5,$6,$7,$8)",[id,p.order_id,p.id,b.requestKey,volume,price,realized,fee]);
     await this.ledger(c,id,b.requestKey+':pnl','realized',realized);await this.ledger(c,id,b.requestKey+':fee','commission',-fee);result={positionId:p.id,price,volume,realized};
    }
   }
   await c.query('INSERT INTO charts_demo_commands(account_id,request_key,payload,result) VALUES($1,$2,$3,$4)',[id,b.requestKey,payload,JSON.stringify(result)]);return result;
  });}catch(error){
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
   const instruments=await Promise.all((await c.query('SELECT * FROM charts_demo_instruments ORDER BY symbol')).rows.map(async row=>{try{const spec=this.spec(row,a);await this.quote(spec);await this.conversion(spec);return {symbol:row.symbol,available:true};}catch(e){return {symbol:row.symbol,available:false,reason:(e as Error).message};}}));
   const base={account,positions,pendingOrders,instruments,executionEnabled:a.account_type==='practice'&&process.env.CHARTS_DEMO_EXECUTION_ENABLED==='true'&&process.env.CHARTS_DEMO_BACKGROUND_ENABLED==='true'};
   try{const v=await this.values(c,a);return {...base,...v,margin:v.usedMargin,valuationAvailable:true,stopoutActive:a.stopout_active||(v.marginLevel!==null&&v.marginLevel<=50),marginWarning:v.marginLevel!==null&&v.marginLevel<=100};}
   catch{const indicative=await this.indicativeValues(positions,Number(a.balance));return {...base,balance:Number(a.balance),equity:null,usedMargin:null,margin:null,freeMargin:null,marginLevel:null,unrealizedProfit:null,...indicative,valuationAvailable:false,stopoutActive:a.stopout_active,marginWarning:null};}
  });
 }

 private async processAccount(id:string){await this.db.transaction(async c=>{
 const a=(await c.query("SELECT * FROM charts_demo_accounts WHERE id=$1 AND account_type='practice' FOR UPDATE SKIP LOCKED",[id])).rows[0];if(!a)return;
 const positions=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0 ORDER BY id',[id,a.generation])).rows;
 const close=async(p:any,q:Quote,s:Instrument,conversion:Conversion,reason:string)=>{validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);const price=executionPrice(p.side,q,true),volume=Number(p.volume),realized=grossProfit(p.side,Number(p.entry_price),price,volume,s,conversion),key='auto:'+p.id;await c.query('UPDATE charts_demo_positions SET volume=0,closed_at=now() WHERE id=$1',[p.id]);await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,realized,reason) VALUES($1,$2,$3,$4,'out',$5,$6,$7,$8)",[id,p.order_id,p.id,key,volume,price,realized,reason]);await this.ledger(c,id,key+':pnl','realized',realized);a.balance=(await c.query('SELECT balance FROM charts_demo_accounts WHERE id=$1',[id])).rows[0].balance;};
 for(const p of positions){const s=p.execution_spec as Instrument;let q:Quote,conversion:Conversion;try{q=await this.quote(s);conversion=await this.conversion(s);if(s.quoteCurrency==='JPY')grossProfit(p.side,Number(p.entry_price),executionPrice(p.side,q,true),Number(p.volume),s,conversion);}catch{await this.exception(c,id,p.id,'position_quote_unavailable');continue;}const reason=protectionTriggered(p.side,p.sl===null?null:Number(p.sl),p.tp===null?null:Number(p.tp),q);if(reason)await close(p,q,s,conversion,reason);}
 let values;try{values=await this.values(c,a);}catch{await this.exception(c,id,id,'valuation_unavailable');if(!a.stopout_active)return;values=null;}
 while(values===null||(values.marginLevel!==null&&values.marginLevel<=50)){await c.query('UPDATE charts_demo_accounts SET stopout_active=true WHERE id=$1',[id]);const rows=(await c.query('SELECT * FROM charts_demo_positions WHERE account_id=$1 AND generation=$2 AND closed_at IS NULL AND volume>0',[id,a.generation])).rows;const candidates=[];for(const p of rows){try{const s=p.execution_spec as Instrument,q=await this.quote(s),conversion=await this.conversion(s),loss=grossProfit(p.side,Number(p.entry_price),executionPrice(p.side,q,true),Number(p.volume),s,conversion);if(loss<0)candidates.push({p,s,q,conversion,loss});}catch{await this.exception(c,id,p.id,'stopout_quote_unavailable');}}candidates.sort((x,y)=>x.loss-y.loss||x.p.id.localeCompare(y.p.id));const x=candidates[0];if(!x)return;try{validateQuote(x.q,x.s,Date.now(),executionSessionOpen(x.s,Date.now()),(x.s as any).openStates??[]);grossProfit(x.p.side,Number(x.p.entry_price),executionPrice(x.p.side,x.q,true),Number(x.p.volume),x.s,x.conversion);}catch{await this.exception(c,id,x.p.id,'stopout_quote_expired');return;}await close(x.p,x.q,x.s,x.conversion,'stopout');try{values=await this.values(c,a);}catch{values=null;}}
 await c.query('UPDATE charts_demo_accounts SET stopout_active=false WHERE id=$1',[id]);
 const orders=(await c.query("SELECT * FROM charts_demo_orders WHERE account_id=$1 AND generation=$2 AND status='pending' ORDER BY created_at,id",[id,a.generation])).rows;
 for(const o of orders){let s:Instrument,q:Quote,conversion:Conversion;try{s=this.spec((await c.query('SELECT * FROM charts_demo_instruments WHERE symbol=$1',[o.symbol])).rows[0],a);q=await this.quote(s);conversion=await this.conversion(s);if(!pendingTriggered(o.side,o.kind,Number(o.requested_price),q))continue;values=await this.values(c,a);validateQuote(q,s,Date.now(),executionSessionOpen(s,Date.now()),(s as any).openStates??[]);}catch{await this.exception(c,id,o.id,'pending_quote_unavailable');continue;}const volume=Number(o.volume),price=executionPrice(o.side,q),loss=grossProfit(o.side,price,executionPrice(o.side,q,true),volume,s,conversion);if((values.marginLevel!==null&&values.marginLevel<=50)||values.freeMargin+loss<margin((q.bid+q.ask)/2,volume,s,conversion)){await c.query("UPDATE charts_demo_orders SET status='rejected',rejection_reason='insufficient_margin' WHERE id=$1",[o.id]);continue;}const p=(await c.query('INSERT INTO charts_demo_positions(account_id,order_id,symbol,side,volume,entry_price,sl,tp,execution_spec) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id',[id,o.id,o.symbol,o.side,volume,price,o.sl,o.tp,JSON.stringify(s)])).rows[0];await c.query("INSERT INTO charts_demo_executions(account_id,order_id,position_id,event_key,direction,volume,price,reason) VALUES($1,$2,$3,$4,'in',$5,$6,'pending_trigger')",[id,o.id,p.id,'pending:'+o.id,volume,price]);await c.query("UPDATE charts_demo_orders SET status='filled' WHERE id=$1",[o.id]);}
 });}
 private async exception(c:PoolClient,id:string,subject:string,reason:string){await c.query('INSERT INTO charts_demo_processing_exceptions(account_id,subject,reason) VALUES($1,$2,$3) ON CONFLICT(account_id,subject,reason) DO UPDATE SET last_seen=now(),occurrences=charts_demo_processing_exceptions.occurrences+1',[id,subject,reason]);}
 private async ledger(c:PoolClient,id:string,key:string,kind:string,amount:number){if(!Number.isFinite(amount))throw new BadRequestException('Invalid amount');const rounded=Decimal.of(amount).fixed();await c.query('INSERT INTO charts_demo_ledger(account_id,event_key,kind,amount) VALUES($1,$2,$3,$4)',[id,key,kind,rounded]);await c.query('UPDATE charts_demo_accounts SET balance=balance+$2::numeric WHERE id=$1',[id,rounded]);}
}
