import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {isAbsolute} from 'node:path';
import {generateEvidence} from './charts-demo-evidence-generator.mjs';
// Run on the independent verifier, not the trading backend. The external executable
// must return signed authoritative findings for the exact stdin snapshot.
export function auditFindings(bytes,env=process.env,{run=spawnSync,read=readFileSync,generate=generateEvidence}={}){
 try{
  const paths=[env.CHARTS_DEMO_FINDINGS_EXECUTABLE,env.CHARTS_DEMO_FINDINGS_PUBLIC_KEY_FILE,env.CHARTS_DEMO_ISSUER_PRIVATE_KEY_FILE];
  if(!paths.every(p=>typeof p==='string'&&isAbsolute(p)))return null;
  const r=run(paths[0],[],{input:bytes,timeout:90000,maxBuffer:262144,shell:false,env:{PATH:env.PATH||'/usr/bin:/bin'}});
  if(r.error||r.status!==0)return null;
  const e=JSON.parse(r.stdout);
  const decode=(v,max)=>{if(typeof v!=='string'||v.length>Math.ceil(max/3)*4)throw Error();const b=Buffer.from(v,'base64');if(!b.length||b.length>max||b.toString('base64')!==v)throw Error();return b;};
  const f=decode(e.findings,65536),sig=decode(e.signature,64);
  if(sig.length!==64)return null;
  const result=generate(bytes,f,sig,read(paths[1]),read(paths[2]));
  return result.eligible===true?{attestation:result.attestation,signature:result.signature}:null;
 }catch{return null;}
}
