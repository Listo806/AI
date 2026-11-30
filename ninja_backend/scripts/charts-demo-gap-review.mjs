// Read-only triage of exported verification snapshot. Never issues passing evidence.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
export function diagnose(s) {
 if (!s || !/^[a-f0-9]{64}$/.test(s.revision) || s.diagnostic_only !== true) throw Error('Invalid diagnostic snapshot');
 for (const k of ['positions','equity','poll_anomalies','tick_summary','reviews','resolutions']) if (!Array.isArray(s[k])) throw Error(`Missing ${k}`);
 const issues=[]; const add=(code,details)=>issues.push({code,details});
 const time=x=>typeof x==='string'?Date.parse(x):NaN;
 const observations=s.equity.map(o=>({...o,t:time(o.observed_at)})).sort((a,b)=>a.t-b.t);
 for(const p of s.positions){
  const start=time(p.opened_at),end=time(p.closed_at);
  if(!Number.isFinite(start)||!Number.isFinite(end)||end<start){add('POSITION_INTERVAL_UNRESOLVED',p.id);continue;}
  const inside=observations.filter(o=>o.t>=start&&o.t<=end);
  const points=[start,...inside.map(o=>o.t),end];
  if(!inside.length)add('NO_EQUITY_SAMPLES',p.id);
  for(let i=1;i<points.length;i++)if(points[i]-points[i-1]>10000)add('EQUITY_SAMPLE_GAP',{position:p.id,from:new Date(points[i-1]).toISOString(),to:new Date(points[i]).toISOString()});
  if(!s.tick_summary.some(t=>t.symbol===p.symbol&&Number(t.ticks)>0&&time(t.oldest)<=start&&time(t.newest)>=end))add('TICK_BOUNDARY_NOT_COVERED',p.id);
 }
 for(const o of observations){if(!Number.isFinite(o.t)||o.equity==null||o.threshold==null||!Number.isFinite(Number(o.equity))||!Number.isFinite(Number(o.threshold)))add('INVALID_EQUITY_SAMPLE',o.id);else if(Number(o.equity)<=Number(o.threshold))add('POSSIBLE_RECORDED_BREACH',o.id);}
 for(const p of s.poll_anomalies)add('POLL_ANOMALY',{symbol:p.symbol,at:p.observed_at,outcome:p.outcome});
 for(const r of s.reviews)if(!s.resolutions.some(x=>x.account_id===r.account_id&&x.generation===r.generation&&x.session_date===r.session_date))add('UNRESOLVED_CUTOFF',r.session_date);
 return {revision:s.revision,issues,automaticPassingAuthorized:false,continuousCoverageVerified:false,requiresReview:true,reason:'Sample diagnostics cannot establish complete provider tick coverage or replay execution and equity.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){if(!process.argv[2])throw Error('Supply private audit JSON path');console.log(JSON.stringify(diagnose(JSON.parse(readFileSync(process.argv[2],'utf8'))),null,2));}
