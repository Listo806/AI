import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
// Sampled unrealized P/L only. Never produces passing evidence or certifies continuity.
export function replay(s){
 if(s?.diagnostic_only!==true||! /^[a-f0-9]{64}$/.test(s.revision)||!Array.isArray(s.ticks)||!Array.isArray(s.executions))throw Error('Invalid snapshot');
 const p=s.position, spec=p?.execution_spec, issues=new Set();
 const t=x=>typeof x==='string'?Date.parse(x):NaN;
 const n=x=>x===null||x===undefined||x===''?NaN:Number(x);
 const start=t(p?.opened_at),end=t(p?.closed_at);
 const result={revision:s.revision,positionId:p?.id,samples:0,minSampledUnrealized:null,maxSampledUnrealized:null,continuousCoverageVerified:false,automaticPassingAuthorized:false};
 const finish=()=>({...result,issues:[...issues]});
 if(s.truncated!==false){issues.add('TRUNCATED_OR_UNKNOWN');return finish();}
 if(!Number.isFinite(start)||!Number.isFinite(end)||end<start||!['buy','sell'].includes(p.side)||!['USD','JPY'].includes(spec?.quoteCurrency)||!(n(spec.contractSize)>0)||!Number.isFinite(n(spec.contractSize))){issues.add('UNSUPPORTED_POSITION');return finish();}
 const entries=s.executions.filter(e=>e.direction==='in'), exits=s.executions.filter(e=>e.direction==='out');
 if(entries.length!==1||entries.length+exits.length!==s.executions.length||!exits.length||s.executions.some(e=>e.position_id!==p.id||!Number.isFinite(t(e.executed_at))||!(n(e.volume)>0)||!Number.isFinite(n(e.volume))||!(n(e.price)>0)||!Number.isFinite(n(e.price)))){issues.add('INVALID_EXECUTIONS');return finish();}
 const entry=entries[0], opened=t(entry.executed_at), volume=n(entry.volume), price=n(entry.price);
 if(opened<start||opened>end||exits.some(e=>t(e.executed_at)<opened||t(e.executed_at)>end)||Math.abs(exits.reduce((a,e)=>a+n(e.volume),0)-volume)>1e-8){issues.add('UNRECONCILED_VOLUME');return finish();}
 const ticks=s.ticks.map(q=>({...q,time:t(q.provider_at),b:n(q.bid),a:n(q.ask)})).sort((a,b)=>a.time-b.time);
 if(ticks.some(q=>!Number.isFinite(q.time)||!Number.isFinite(q.b)||!Number.isFinite(q.a)||q.b<=0||q.a<q.b)){issues.add('INVALID_TICK');return finish();}
 let fx=null,last=opened;
 for(const q of ticks){
  if(q.stale!==false){issues.add('UNVERIFIED_TICK_STATE');continue;}
  if(['USDJPY','USD/JPY'].includes(q.symbol))fx=q;
  if(q.symbol!==p.symbol||q.time<opened||q.time>end)continue;
  if(q.time-last>10000)issues.add('SAMPLE_GAP');last=q.time;
  if(exits.some(e=>t(e.executed_at)===q.time)||q.time===opened){issues.add('AMBIGUOUS_EVENT_ORDER');continue;}
  const remaining=volume-exits.filter(e=>t(e.executed_at)<q.time).reduce((a,e)=>a+n(e.volume),0);
  if(remaining<=0)continue;
  let pnl=(p.side==='buy'?q.b-price:price-q.a)*remaining*n(spec.contractSize);
  if(spec.quoteCurrency==='JPY'){if(!fx||q.time-fx.time>10000){issues.add('MISSING_CONVERSION');continue;}pnl/=pnl>=0?fx.a:fx.b;}
  if(!Number.isFinite(pnl)){issues.add('INVALID_PNL');continue;}
  result.samples++;result.minSampledUnrealized=result.minSampledUnrealized===null?pnl:Math.min(result.minSampledUnrealized,pnl);result.maxSampledUnrealized=result.maxSampledUnrealized===null?pnl:Math.max(result.maxSampledUnrealized,pnl);
 }
 if(end-last>10000)issues.add('SAMPLE_GAP');if(!result.samples)issues.add('NO_REPLAY_SAMPLES');
 issues.add('PROVIDER_COMPLETENESS_UNVERIFIED');return finish();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(!process.argv[2])throw Error('Supply private tick snapshot');console.log(JSON.stringify(replay(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2));}
