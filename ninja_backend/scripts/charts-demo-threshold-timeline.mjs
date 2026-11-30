// Diagnostic only: statement timestamps are not commit timestamps.
const decimal=x=>{const m=String(x).match(/^(\d+)(?:\.(\d{1,8}))?$/);if(!m)throw Error('Invalid threshold');return BigInt(m[1])*100000000n+BigInt((m[2]||'').padEnd(8,'0'));};
const time=x=>{const t=Date.parse(x);if(!Number.isFinite(t))throw Error('Invalid timestamp');return t;};
export function thresholdTimeline(s){
 const issues=[];const events=[];
 try {
 const a=s.account;const start=time(a.created_at),end=time(s.snapshot_at),initial=decimal(a.starting_balance)-BigInt(a.rules.allowance)*1000000n;
 let prev=null,last=-Infinity,lastId=0n;
 for(const e of s.threshold_events??[]){
 const t=time(e.effective_at),v=decimal(e.threshold),id=BigInt(e.id);
 if(e.account_id!==a.id||e.generation!==a.generation||id<=lastId||t<last||t>end||v<initial||v>decimal(a.starting_balance))throw Error('Invalid event');
 if(prev===null){if(e.previous_threshold!==null||!['creation','migration_baseline'].includes(e.origin))throw Error('Invalid baseline');if(e.origin!=='creation'||v!==initial||t<start)issues.push('PRE_MIGRATION_HISTORY_UNKNOWN');}
 else if(e.origin!=='increase'||decimal(e.previous_threshold)!==prev||v<=prev)throw Error('Broken threshold chain');
 if(t===last)issues.push('AMBIGUOUS_THRESHOLD_TIMESTAMP');
 events.push({t,v});prev=v;last=t;lastId=id;
 }
 if(prev===null||prev!==decimal(a.challenge_threshold))throw Error('Missing or mismatched final threshold');
 return {issues,events,valid:true};
 }catch(e){return {issues:[...issues,'INVALID_THRESHOLD_TIMELINE: '+e.message],events:[],valid:false};}
}
