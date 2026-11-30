import {auditFindings} from './charts-demo-findings-auditor.mjs';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {submitSignedEvidence} from './charts-demo-submit-signed-evidence.mjs';

// External independent auditor protocol: raw snapshot on stdin, JSON envelope on stdout.
// No local signing or inference of completeness from sampled quotes.
export function configuredAuditor(env=process.env, {run=spawnSync,read=readFileSync,submit=submitSignedEvidence}={}) {
 const executable=env.CHARTS_DEMO_AUDITOR_EXECUTABLE, keyFile=env.CHARTS_DEMO_VERIFIER_PUBLIC_KEY_FILE;
 if(env.CHARTS_DEMO_FINDINGS_EXECUTABLE){
  if(executable||!keyFile||!isAbsolute(keyFile))throw Error('Choose one auditor mode and a trusted issuer public key');
  const key=read(keyFile);
  return {audit:bytes=>auditFindings(bytes,env,{run,read}),submit:(bytes,a,s)=>submit(bytes,a,s,key)};
 }
 if(!executable&&!keyFile)return {};
 if(!executable||!keyFile||!isAbsolute(executable)||!isAbsolute(keyFile))throw Error('Auditor requires absolute executable and trusted key paths');
 const key=read(keyFile);
 function decode(value,max){
  if(typeof value!=='string'||value.length>Math.ceil(max/3)*4||! /^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('Invalid auditor envelope');
  const b=Buffer.from(value,'base64');if(b.length>max||b.toString('base64')!==value)throw Error('Invalid auditor encoding');return b;
 }
 return {
  audit(bytes){
   const r=run(executable,[],{input:bytes,timeout:120000,maxBuffer:262144,shell:false,env:{PATH:env.PATH||'/usr/bin:/bin'}});
   if(r.error||r.status!==0)return null;
   try{const e=JSON.parse(r.stdout);const attestation=decode(e.attestation,65536),signature=decode(e.signature,64);if(signature.length!==64)return null;return {attestation,signature};}catch{return null;}
  },
  submit(bytes,attestation,signature){return submit(bytes,attestation,signature,key);}
 };
}
