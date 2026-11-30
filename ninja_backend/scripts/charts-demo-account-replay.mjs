import {thresholdTimeline} from './charts-demo-threshold-timeline.mjs';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
// Diagnostic replay, not a certificate. Fixed-point arithmetic at database scale.
const S=100000000n;
function dec(x){const m=String(x).match(/^(-?)(\d+)(?:\.(\d{1,8}))?$/);if(!m)throw Error('Invalid decimal');return (m[1]? -1n:1n)*(BigInt(m[2])*S+BigInt((m[3]||'').padEnd(8,'0')));}
function div(a,b){if(b<=0n)throw Error('Invalid divisor');return (a<0n?-1n:1n)*(( (a<0n?-a:a)+b/2n)/b);}
const fmt=x=>x===null?null:`${x<0n?'-':''}${(x<0n?-x:x)/S}.${String((x<0n?-x:x)%S).padStart(8,'0')}`;
function time(x){const t=typeof x==='string'?Date.parse(x):NaN;if(!Number.isFinite(t))throw Error('Invalid timestamp');return t;}
export function replayAccount(s){
 const issues=new Set(['PROVIDER_COMPLETENESS_UNVERIFIED','THRESHOLD_ACTIVATION_TIMES_UNVERIFIED']);
 const r={revision:s?.revision,samples:0,minSampledEquity:null,maxSampledEquity:null,sampledBreachAtInitialThreshold:false,sampledBelowFinalThreshold:false,sampledBelowLastObservedThreshold:false,observedBreach:false,continuousCoverageVerified:false,automaticPassingAuthorized:false};
 let min=null,max=null;
 const finish=()=>({...r,minSampledEquity:fmt(min),maxSampledEquity:fmt(max),issues:[...issues]});
 try{
 if(s?.diagnostic_only!==true||! /^[a-f0-9]{64}$/.test(s.revision)||s.truncated!==false)throw Error('Invalid or truncated snapshot');
 const a=s.account;if(a.account_type!=='challenge'||a.currency!=='USD')throw Error('Unsupported account');
 const start=time(a.created_at),end=time(s.snapshot_at),initial=dec(a.starting_balance)-BigInt(a.rules.allowance)*S/100n,final=dec(a.challenge_threshold);
 if(end<start||final<initial||final>dec(a.starting_balance))throw Error('Invalid threshold or window');
 const events=new Map(),positions=new Map(),quotes=new Map(),active=new Map();
 const add=(t,k,v)=>{if(!events.has(t))events.set(t,{ticks:[],ledger:[],executions:[],equity:[]});events.get(t)[k].push(v);};
 for(const p of s.positions){if(positions.has(p.id)||p.account_id!==a.id||p.generation!==a.generation||!['buy','sell'].includes(p.side)||!['USD','JPY'].includes(p.execution_spec?.quoteCurrency)||dec(p.execution_spec.contractSize)<=0n)throw Error('Invalid position');positions.set(p.id,{...p,remaining:0n,entries:0});}
 const ids=new Set();for(const e of s.executions){if(ids.has(e.id)||e.account_id!==a.id||!positions.has(e.position_id)||!['in','out'].includes(e.direction)||dec(e.volume)<=0n||dec(e.price)<=0n)throw Error('Invalid execution');ids.add(e.id);add(time(e.executed_at),'executions',e);}
 ids.clear();let deposits=0;for(const l of s.ledger){if(ids.has(l.id)||l.account_id!==a.id||!['deposit','realized','commission','swap','review_adjustment'].includes(l.kind))throw Error('Invalid ledger');ids.add(l.id);if(l.kind==='deposit'){deposits++;if(l.event_key!=='initial-deposit'||dec(l.amount)!==dec(a.starting_balance))throw Error('Invalid deposit');}add(time(l.occurred_at),'ledger',l);}
 if(deposits!==1)throw Error('Missing initial deposit');
 for(const q of s.ticks){const t=time(q.provider_at),b=dec(q.bid),ask=dec(q.ask);if(b<=0n||ask<b)throw Error('Invalid quote');add(t,'ticks',{...q,t,b,ask});}
 for(const o of s.equity){if(o.account_id!==a.id||o.generation!==a.generation)throw Error('Invalid observation');add(time(o.observed_at),'equity',o);if(o.equity===null)issues.add('MISSING_MONITORING');else if(dec(o.equity)<=dec(o.threshold))r.observedBreach=true;}
 const timeline=thresholdTimeline(s);for(const issue of timeline.issues)issues.add(issue);
 let thresholdIndex=0,recordedThreshold=null;
 r.sampledBelowRecordedThreshold=false;
 let balance=0n,last=null,knownThreshold=initial;const fxKey='USDJPY';
 for(const [t,g] of [...events].sort((a,b)=>a[0]-b[0])){
 if(t>end)throw Error('Future event');
 const seen=new Map();for(const q of g.ticks){const key=q.symbol==='USD/JPY'?fxKey:q.symbol;if(seen.has(key)&&(seen.get(key).b!==q.b||seen.get(key).ask!==q.ask))issues.add('AMBIGUOUS_TICK_ORDER');seen.set(key,q);quotes.set(key,q);}
 if(t<start){if(g.ledger.length||g.executions.length||g.equity.length)throw Error('Pre-account event');continue;}
 while(thresholdIndex<timeline.events.length&&timeline.events[thresholdIndex].t<t)recordedThreshold=timeline.events[thresholdIndex++].v;
 const thresholdBoundary=timeline.events[thresholdIndex]?.t===t;
 if(thresholdBoundary)issues.add('THRESHOLD_EVENT_BOUNDARY');
 if(active.size&&last!==null&&t-last>10000)issues.add('SAMPLE_GAP');last=t;
 for(const o of g.equity){const th=dec(o.threshold);if(th<knownThreshold||th>final)issues.add('THRESHOLD_HISTORY_MISMATCH');else knownThreshold=th;}
 for(const l of g.ledger)balance+=dec(l.amount);
 for(const e of g.executions){const p=positions.get(e.position_id),v=dec(e.volume);if(e.direction==='in'){if(p.entries++||dec(e.price)!==dec(p.entry_price))throw Error('Entry mismatch');p.remaining=v;active.set(p.id,p);}else{if(!p.entries||v>p.remaining)throw Error('Exit mismatch');p.remaining-=v;if(!p.remaining)active.delete(p.id);}}
 if(g.executions.length||g.ledger.length){issues.add('NON_ATOMIC_EVENT_TIMELINE');continue;}
 if(!g.ticks.length&&!g.equity.length)continue;
 let equity=balance,valid=true;
 const get=k=>{const q=quotes.get(k==='USD/JPY'?fxKey:k);return q&&q.stale===false&&t-q.t<=10000?q:null;};
 for(const p of active.values()){const q=get(p.symbol);if(!q){valid=false;issues.add('MISSING_OR_STALE_QUOTE');break;}const diff=p.side==='buy'?q.b-dec(p.entry_price):dec(p.entry_price)-q.ask;let pnl=div(diff*p.remaining*dec(p.execution_spec.contractSize),S*S);if(p.execution_spec.quoteCurrency==='JPY'){const fx=get(fxKey);if(!fx){valid=false;issues.add('MISSING_CONVERSION');break;}pnl=div(pnl*S,pnl>=0n?fx.ask:fx.b);}equity+=pnl;}
 if(!valid)continue;r.samples++;min=min===null||equity<min?equity:min;max=max===null||equity>max?equity:max;if(!thresholdBoundary&&recordedThreshold!==null&&equity<=recordedThreshold)r.sampledBelowRecordedThreshold=true;if(equity<=initial)r.sampledBreachAtInitialThreshold=true;if(equity<=final)r.sampledBelowFinalThreshold=true;if(equity<=knownThreshold)r.sampledBelowLastObservedThreshold=true;
 }
 if(balance!==dec(a.balance))issues.add('BALANCE_MISMATCH');for(const p of positions.values())if(p.entries!==1||p.remaining!==dec(p.volume)||Boolean(p.closed_at)!==(p.remaining===0n))issues.add('POSITION_MISMATCH');
 if(active.size)issues.add('OPEN_POSITIONS');if(!r.samples)issues.add('NO_REPLAY_SAMPLES');if(a.challenge_cutoff_exception!==false)issues.add('CUTOFF_EXCEPTION');
 }catch(e){issues.add('INVALID_SNAPSHOT: '+e.message);}
 return finish();
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(!process.argv[2])throw Error('Supply private account snapshot');console.log(JSON.stringify(replayAccount(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2));}
