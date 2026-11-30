import {createHash,createPublicKey,createPrivateKey,verify,sign} from 'node:crypto';
import {prepareEvidence} from './charts-demo-evidence-provider.mjs';
import {verifyHistoricalTicks} from './charts-demo-tick-verification.mjs';
const digest=b=>createHash('sha256').update(b).digest('hex');
// Run only inside the independent verifier trust boundary. Findings must come
// from an independently provisioned authoritative audit key, not the trading worker.
export function generateEvidence(bytes,findingsBytes,signature,auditKey,issuerKey,now=Date.now()){
 const deny=reason=>({eligible:false,reason});
 try{
 const source=createPublicKey(auditKey),issuer=createPrivateKey(issuerKey);
 if(source.asymmetricKeyType!=='ed25519'||issuer.asymmetricKeyType!=='ed25519'||!verify(null,findingsBytes,source,signature))return deny('INVALID_FINDINGS_SIGNATURE');
 if(source.export({type:'spki',format:'der'}).equals(createPublicKey(issuer).export({type:'spki',format:'der'})))return deny('KEYS_NOT_INDEPENDENT');
 const s=JSON.parse(bytes),f=JSON.parse(findingsBytes),a=s.account;
 if(f.version!==1||f.kind!=='authoritative_audit_findings'||f.snapshotSha256!==digest(bytes)||f.accountId!==a?.id||f.generation!==a.generation||f.revision!==s.revision)return deny('FINDINGS_BINDING');
 const issued=Date.parse(f.issuedAt),expires=Date.parse(f.expiresAt),snapshot=Date.parse(s.snapshot_at);
 if(![issued,expires,snapshot,now].every(Number.isFinite)||issued<snapshot||issued>now||expires<=now||expires-issued>86400000)return deny('FINDINGS_TIME');
 const flags=['continuousEquityVerified','calendarVerified','executionVerified','allGapsResolved','thresholdTimingVerified','providerCompletenessVerified'];
 if(!flags.every(k=>f[k]===true)||f.observedBreach!==false||typeof f.reference!=='string'||!f.reference.trim()||f.reference.length>400)return deny('INCOMPLETE_FINDINGS');
 const ticks=verifyHistoricalTicks(s);
 // Conservative: even independently resolved gaps require a clean local snapshot.
 if(!ticks.sampledCoverageAcceptable)return deny('TICK_DIAGNOSTICS_REQUIRE_REVIEW');
 const attestation=Buffer.from(JSON.stringify({version:1,source:'authoritative_bid_ask_and_execution_audit',snapshotSha256:digest(bytes),accountId:a.id,generation:a.generation,revision:s.revision,issuedAt:new Date(now).toISOString(),expiresAt:new Date(Math.min(expires,now+3600000)).toISOString(),continuousEquityVerified:true,calendarVerified:true,executionVerified:true,allGapsResolved:true,thresholdTimingVerified:true,observedBreach:false,reference:`findings:${digest(findingsBytes)}:${f.reference}`}));
 const sig=sign(null,attestation,issuer);
 const result=prepareEvidence(bytes,attestation,sig,createPublicKey(issuer).export({type:'spki',format:'pem'}),now);
 return result.eligible?{eligible:true,attestation,signature:sig}:result;
 }catch{return deny('GENERATION_FAILED');}
}
