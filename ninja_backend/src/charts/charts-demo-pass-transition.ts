import { automaticPassAllowed, PassingInput } from './charts-demo-pass-evidence';
export interface StoredEvidence { revision:string; continuous_equity_verified:boolean; calendar_verified:boolean; execution_verified:boolean; observed_breach:boolean; consumed_at:unknown; issued_at:Date|string|null; expires_at:Date|string|null }
export function storedPassAllowed(input:PassingInput, revision:string, evidence:StoredEvidence|null, now=Date.now()):boolean {
 if(!evidence || !evidence.issued_at || !evidence.expires_at)return false;
 const issued=new Date(evidence.issued_at).getTime(), expires=new Date(evidence.expires_at).getTime();
 if(![issued,expires,now].every(Number.isFinite)||issued>now||expires<=now||expires-issued>86400000)return false;
 return !!evidence && evidence.consumed_at===null && /^[a-f0-9]{64}$/.test(revision) && automaticPassAllowed(input,{revisionMatches:evidence.revision===revision,continuousEquityVerified:evidence.continuous_equity_verified,calendarVerified:evidence.calendar_verified,executionVerified:evidence.execution_verified,observedBreach:evidence.observed_breach});
}
