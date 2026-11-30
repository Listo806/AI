import {readFileSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {prepareEvidence} from './charts-demo-evidence-provider.mjs';
// Run under the independent verifier identity, never the trading worker.
export function submitSignedEvidence(snapshot,attestation,signature,key,run=spawnSync){
 const evidence=prepareEvidence(snapshot,attestation,signature,key);
 if(!evidence.eligible)return evidence;
 const args=['-X','-w','-qAt','-v','ON_ERROR_STOP=1'];
 for(const k of ['account_id','revision','issued_at','expires_at','reference','equity_verified','calendar_verified','execution_verified','observed_breach'])args.push('-v',`${k}=${evidence[k]}`);
 args.push('-f',fileURLToPath(new URL('./charts-demo-submit-evidence.sql',import.meta.url)));
 const result=run('psql',args,{encoding:'utf8',timeout:30000,maxBuffer:65536});
 if(result.error||result.status!==0)return {eligible:false,reason:'DATABASE_SUBMISSION_FAILED'};
 const expected=`${evidence.account_id}|${evidence.revision}`;
 if(result.stdout.trim()!==expected)return {eligible:false,reason:'EVIDENCE_NOT_INSERTED'};
 return {eligible:true,submitted:true,account_id:evidence.account_id,revision:evidence.revision};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{
 const [s,a,sig]=process.argv.slice(2);const key=process.env.CHARTS_DEMO_VERIFIER_PUBLIC_KEY_FILE;
 if(!key||!s||!a||!sig)throw Error('Require configured trusted public key file and three input files');
 const r=submitSignedEvidence(readFileSync(s),readFileSync(a),readFileSync(sig),readFileSync(key));console.log(JSON.stringify(r));if(!r.submitted)process.exitCode=2;
}catch(e){console.error('Submission rejected:',e.message);process.exitCode=2;}}
