import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {configuredAuditor} from './charts-demo-authoritative-adapter.mjs';
import {verifyCycle,exportSnapshot} from './charts-demo-verification-cycle.mjs';
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export async function runBatch({list, snapshot=exportSnapshot, audit, submit, record}) {
 const ids=await list();
 if(!Array.isArray(ids)||ids.length>100||ids.some(id=>!uuid.test(id)))throw Error('Invalid batch');
 const results=[];
 for(const id of new Set(ids)) {
  try {
   const bytes=await snapshot(id), s=JSON.parse(bytes);
   if(s.account?.id!==id||!Number.isSafeInteger(s.account.generation)||!/^[a-f0-9]{64}$/.test(s.revision))throw Error('Invalid snapshot identity');
   const result=await verifyCycle(id,{exportSnapshot:()=>bytes,audit,submit});
   if(result.status==='ADMIN_REVIEW_REQUIRED') {
    const reason=String(result.reason).slice(0,200);
    const stored=await record({id,generation:s.account.generation,revision:s.revision,reason});
    results.push({...result,status:stored?'ADMIN_REVIEW_REQUIRED':'STALE_SNAPSHOT'});
   } else results.push(result);
  } catch {results.push({accountId:id,status:'VERIFICATION_ERROR'});}
 }
 return results;
}
function sql(query,vars={}) {
 const args=['-X','-w','-qAt','-v','ON_ERROR_STOP=1'];
 for(const [k,v] of Object.entries(vars))args.push('-v',`${k}=${v}`);
 const r=spawnSync('psql',args,{input:query,encoding:'utf8',timeout:60000,maxBuffer:1048576});
 if(r.error||r.status!==0)throw Error('Database operation failed');return r.stdout.trim();
}
export function listCandidates(){return sql(`SELECT a.id FROM charts_demo_accounts a WHERE a.account_type='challenge' AND a.challenge_status='target_reached_pending_checks' AND COALESCE((SELECT d.decision FROM charts_demo_verification_decisions d WHERE d.account_id=a.id AND d.generation=a.generation ORDER BY d.id DESC LIMIT 1),'') <> 'hold' AND NOT EXISTS (SELECT 1 FROM charts_demo_pass_evidence e WHERE e.account_id=a.id AND e.generation=a.generation AND e.revision=charts_demo_pass_revision(a.id) AND e.consumed_at IS NULL AND e.issued_at<=clock_timestamp() AND e.expires_at>clock_timestamp() AND e.continuous_equity_verified AND e.calendar_verified AND e.execution_verified AND NOT e.observed_breach AND e.issued_at>COALESCE((SELECT d.created_at FROM charts_demo_verification_decisions d WHERE d.account_id=a.id AND d.generation=a.generation ORDER BY d.id DESC LIMIT 1),'-infinity'::timestamptz)) AND NOT EXISTS (SELECT 1 FROM charts_demo_verification_queue q WHERE q.account_id=a.id AND q.generation=a.generation AND q.revision=charts_demo_pass_revision(a.id) AND q.last_seen_at>clock_timestamp()-interval '5 minutes') ORDER BY a.id LIMIT 100;`).split('\n').filter(Boolean);}
export function recordReview({id,generation,revision,reason}) {
 return sql(`INSERT INTO charts_demo_verification_queue(account_id,generation,revision,reason) SELECT id,generation,:'revision',:'reason' FROM charts_demo_accounts WHERE id=:'id'::uuid AND generation=:'generation'::integer AND challenge_status='target_reached_pending_checks' AND charts_demo_pass_revision(id)=:'revision' ON CONFLICT(account_id,generation,revision) DO UPDATE SET last_seen_at=clock_timestamp(),reason=excluded.reason RETURNING account_id;`,{id,generation,revision,reason})===id;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{if(process.env.CHARTS_DEMO_VERIFIED_PASS_ENABLED!=='true'||process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='true')throw Error('Verification batch disabled');const results=await runBatch({list:listCandidates,record:recordReview,...configuredAuditor()});console.log(JSON.stringify(results));if(results.some(r=>r.status==='VERIFICATION_ERROR'))process.exitCode=2;}catch(e){console.error(e.message);process.exitCode=2;}}
