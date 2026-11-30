import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {replayAccount} from './charts-demo-account-replay.mjs';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
// Independent verifier orchestration. The audit adapter must certify authoritative data,
// not infer completeness from polling or from diagnostic replay.
export async function verifyCycle(id,{exportSnapshot,audit,submit}) {
 if(!uuid.test(id))throw Error('Invalid account ID');
 const bytes=await exportSnapshot(id),s=JSON.parse(bytes);
 const review=reason=>({status:'ADMIN_REVIEW_REQUIRED',accountId:id,reason});
 if(s.account?.id!==id||s.account.challenge_status!=='target_reached_pending_checks'||s.account.challenge_cutoff_exception!==false||s.account.stopout_active!==false||s.truncated!==false)return review('ACCOUNT_RESTRICTED');
 const replay=replayAccount(s);
 if(replay.observedBreach||replay.sampledBreachAtInitialThreshold||replay.sampledBelowRecordedThreshold)return review('BREACH_EVIDENCE');
 if(!audit)return review('AUTHORITATIVE_AUDITOR_UNAVAILABLE');
 const result=await audit(bytes,{sha256:createHash('sha256').update(bytes).digest('hex'),replay});
 if(!result?.attestation||!result?.signature)return review('AUTHORITATIVE_EVIDENCE_UNAVAILABLE');
 const accepted=await submit(bytes,result.attestation,result.signature);
 return accepted.submitted===true?{status:'EVIDENCE_SUBMITTED',accountId:id,revision:s.revision}:review(accepted.reason||'SUBMISSION_REJECTED');
}
export function exportSnapshot(id,run=spawnSync){
 if(!uuid.test(id))throw Error('Invalid account ID');
 const r=run('psql',['-X','-w','-qAt','-v','ON_ERROR_STOP=1','-v',`account_id=${id}`,'-f',fileURLToPath(new URL('./charts-demo-export-account-replay.sql',import.meta.url))],{timeout:60000,maxBuffer:64*1024*1024});
 if(r.error||r.status!==0||!r.stdout?.length)throw Error('Snapshot export failed');return r.stdout;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
 const [id]=process.argv.slice(2);
 const result=await verifyCycle(id,{exportSnapshot});
 console.log(JSON.stringify(result));process.exitCode=2;
}catch(e){console.error('Verification cycle failed:',e.message);process.exitCode=2;}}
