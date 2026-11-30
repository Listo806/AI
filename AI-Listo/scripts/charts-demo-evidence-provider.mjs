import {createHash,verify,createPublicKey} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {replayAccount} from './charts-demo-account-replay.mjs';
// Independent attestation intake. Never promotes polling diagnostics into proof.
export function prepareEvidence(snapshotBytes, attestationBytes, signature, trustedKey, now=Date.now()) {
 const s=JSON.parse(snapshotBytes), a=s.account, t=JSON.parse(attestationBytes);
 const deny=reason=>({eligible:false,reason});
 const key=createPublicKey(trustedKey);
 if(key.asymmetricKeyType!=='ed25519'||!verify(null,attestationBytes,key,signature))return deny('INVALID_SIGNATURE');
 if(t.version!==1||t.snapshotSha256!==createHash('sha256').update(snapshotBytes).digest('hex')||t.accountId!==a?.id||t.generation!==a.generation||t.revision!==s.revision)return deny('SNAPSHOT_BINDING');
 if(!/^[a-f0-9]{64}$/.test(s.revision)||! /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(a.id)||!Number.isSafeInteger(a.generation))return deny('INVALID_IDENTITY');
 const issued=Date.parse(t.issuedAt),expires=Date.parse(t.expiresAt),snapshot=Date.parse(s.snapshot_at);
 if(![issued,expires,snapshot,now].every(Number.isFinite)||issued<snapshot||issued>now||expires<=now||expires-issued>86400000)return deny('ATTESTATION_TIME');
 if(t.source!=='authoritative_bid_ask_and_execution_audit'||!['continuousEquityVerified','calendarVerified','executionVerified','allGapsResolved','thresholdTimingVerified'].every(k=>t[k]===true)||t.observedBreach!==false||typeof t.reference!=='string'||!t.reference.trim()||t.reference.length>500)return deny('INCOMPLETE_ATTESTATION');
 if(a.account_type!=='challenge'||a.challenge_status!=='target_reached_pending_checks'||a.challenge_cutoff_exception!==false||a.stopout_active!==false||s.truncated!==false)return deny('ACCOUNT_RESTRICTED');
 if(!Array.isArray(s.positions)||!Array.isArray(s.orders)||s.positions.some(p=>!p.closed_at)||s.orders.some(o=>o.status==='pending'))return deny('OPEN_EXPOSURE');
 const r=replayAccount(s);
 if(r.observedBreach||r.sampledBreachAtInitialThreshold)return deny('BREACH_DETECTED');
 // Only independently certified gaps/timing can be cleared; structural errors never are.
 const reviewable=new Set(['PROVIDER_COMPLETENESS_UNVERIFIED','THRESHOLD_ACTIVATION_TIMES_UNVERIFIED','SAMPLE_GAP','MISSING_MONITORING','MISSING_OR_STALE_QUOTE','MISSING_CONVERSION','NON_ATOMIC_EVENT_TIMELINE','THRESHOLD_EVENT_BOUNDARY','AMBIGUOUS_TICK_ORDER','AMBIGUOUS_THRESHOLD_TIMESTAMP','PRE_MIGRATION_HISTORY_UNKNOWN']);
 if(r.issues.some(i=>!reviewable.has(i))||r.sampledBelowRecordedThreshold)return deny('REPLAY_REQUIRES_REVIEW');
 return {eligible:true,issued_at:new Date(issued).toISOString(),expires_at:new Date(expires).toISOString(),account_id:a.id,revision:s.revision,reference:`signed:${createHash('sha256').update(attestationBytes).digest('hex')}:${t.reference}`,equity_verified:true,calendar_verified:true,execution_verified:true,observed_breach:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{const [s,a,sig,key]=process.argv.slice(2);const result=prepareEvidence(readFileSync(s),readFileSync(a),readFileSync(sig),readFileSync(key));console.log(JSON.stringify(result,null,2));if(!result.eligible)process.exitCode=2;}catch(e){console.error('Evidence rejected:',e.message);process.exitCode=2;}}
