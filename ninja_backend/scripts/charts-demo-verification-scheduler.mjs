import {setTimeout as delay} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
import {configuredAuditor} from './charts-demo-authoritative-adapter.mjs';
import {runBatch,listCandidates,recordReview} from './charts-demo-verification-batch.mjs';
export async function schedule({run,signal,interval=300000,wait=delay,report=console.log}) {
 if(!Number.isSafeInteger(interval)||interval<60000)throw Error('Invalid interval');
 while(!signal.aborted){
  try{report(await run());}catch{report({status:'BATCH_ERROR'});}
  if(signal.aborted)break;
  try{await wait(interval,undefined,{signal});}catch(e){if(!signal.aborted)throw e;}
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 if(process.env.CHARTS_DEMO_VERIFIED_PASS_ENABLED!=='true'||process.env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='true'){console.error('Verification scheduler disabled');process.exitCode=1;}
 else {const adapters=configuredAuditor();const controller=new AbortController();for(const event of ['SIGINT','SIGTERM'])process.once(event,()=>controller.abort());await schedule({signal:controller.signal,run:()=>runBatch({list:listCandidates,record:recordReview,...adapters}),report:r=>console.log(JSON.stringify(r))});}
}
