import {readFileSync} from 'node:fs';
import {generateEvidence} from './charts-demo-evidence-generator.mjs';
// Standalone auditor-side CLI. Never configure issuer private key on backend.
try{
 const [snapshot,findings,signature]=process.argv.slice(2);
 const audit=process.env.CHARTS_DEMO_FINDINGS_PUBLIC_KEY_FILE,issuer=process.env.CHARTS_DEMO_ISSUER_PRIVATE_KEY_FILE;
 if(!snapshot||!findings||!signature||!audit||!issuer)throw Error('Missing inputs');
 const r=generateEvidence(...[snapshot,findings,signature,audit,issuer].map(p=>readFileSync(p)));
 if(!r.eligible){console.log(JSON.stringify(r));process.exitCode=2;}else console.log(JSON.stringify({attestation:r.attestation.toString('base64'),signature:r.signature.toString('base64')}));
}catch{console.error('Evidence generation failed');process.exitCode=2;}
