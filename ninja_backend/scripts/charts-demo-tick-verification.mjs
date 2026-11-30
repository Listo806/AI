// Diagnostic coverage only: sampled quotes cannot prove provider completeness.
const ms=v=>typeof v==='string'&&/T.*(?:Z|[+-]\d\d:\d\d)$/.test(v)?Date.parse(v):NaN;
const symbol=v=>v==='USDJPY'?'USD/JPY':v;
const price=v=>{const s=String(v);if(!/^\d+(?:\.\d{1,8})?$/.test(s))throw Error('Invalid price');const [a,b='']=s.split('.');return BigInt(a)*100000000n+BigInt(b.padEnd(8,'0'));};
export function verifyHistoricalTicks(s){
 const issues=new Set(['PROVIDER_COMPLETENESS_UNVERIFIED']);const windows=new Map(),ticks=new Map();
 const add=(k,a,b)=>{k=symbol(k);if(typeof k!=='string'||!k||!Number.isFinite(a)||!Number.isFinite(b)||b<a){issues.add('INVALID_EXPOSURE_WINDOW');return;}if(!windows.has(k))windows.set(k,[]);windows.get(k).push([a,b]);};
 if(s?.truncated!==false)issues.add('TRUNCATED_SNAPSHOT');
 if(!Array.isArray(s?.positions)||!Array.isArray(s?.ticks)||!Array.isArray(s?.poll_anomalies))throw Error('Invalid snapshot arrays');
 for(const p of s.positions){const a=ms(p.opened_at),b=ms(p.closed_at??s.snapshot_at);add(p.symbol,a,b);if(p.execution_spec?.quoteCurrency==='JPY')add('USD/JPY',a,b);else if(p.execution_spec?.quoteCurrency!=='USD')issues.add('UNSUPPORTED_CONVERSION');}
 for(const q of s.ticks){const k=symbol(q.symbol);if(!windows.has(k))continue;try{const t=ms(q.provider_at),bid=price(q.bid),ask=price(q.ask);if(!Number.isFinite(t)||bid<=0n||ask<bid||q.stale!==false)throw Error();if(!ticks.has(k))ticks.set(k,[]);ticks.get(k).push({t,bid,ask});}catch{issues.add('INVALID_OR_STALE_TICK');}}
 const gaps=[];let gapCount=0;const gap=(k,a,b,reason)=>{issues.add(reason);gapCount++;if(gaps.length<1000)gaps.push({symbol:k,from:new Date(a).toISOString(),to:new Date(b).toISOString(),reason});};
 for(const [k,raw] of windows){raw.sort((a,b)=>a[0]-b[0]);const merged=[];for(const w of raw){const last=merged.at(-1);if(last&&w[0]<=last[1])last[1]=Math.max(last[1],w[1]);else merged.push([...w]);}
 const rows=(ticks.get(k)||[]).sort((a,b)=>a.t-b.t);let i=0;for(const [a,b] of merged){while(i<rows.length&&rows[i].t<a-10000)i++;let prev=null;let j=i;for(;j<rows.length&&rows[j].t<=b;j++){const q=rows[j];if(prev&&q.t===prev.t&&(q.bid!==prev.bid||q.ask!==prev.ask))gap(k,q.t,q.t,'AMBIGUOUS_TICK_ORDER');if(!prev&&q.t>a)gap(k,a,q.t,'MISSING_OPEN_QUOTE');if(prev&&q.t-prev.t>10000&&q.t>a)gap(k,Math.max(a,prev.t+10000),q.t,'TICK_GAP');prev=q;}if(!prev)gap(k,a,b,'MISSING_TICKS');else if(b-prev.t>10000)gap(k,Math.max(a,prev.t+10000),b,'MISSING_END_COVERAGE');}
 }
 for(const p of s.poll_anomalies){const t=ms(p.observed_at),start=ms(p.previous_at??p.observed_at);if(!Number.isFinite(t)||!Number.isFinite(start)){issues.add('INVALID_POLL_TIMESTAMP');continue;}if((windows.get(symbol(p.symbol))||[]).some(([a,b])=>start<=b&&t>=a))issues.add('POLL_ANOMALY_DURING_EXPOSURE');}
 return {continuousCoverageVerified:false,automaticPassingAuthorized:false,sampledCoverageAcceptable:issues.size===1,issues:[...issues],gapCount,gaps,gapsTruncated:gapCount>gaps.length};
}

// CLI: node scripts/charts-demo-tick-verification.mjs < snapshot.json
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const report=verifyHistoricalTicks(JSON.parse(readFileSync(0,'utf8')));console.log(JSON.stringify(report,null,2));process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=1;}}
