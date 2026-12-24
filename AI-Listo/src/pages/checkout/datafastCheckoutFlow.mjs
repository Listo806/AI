export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const VALIDATION_URL = 'https://www.datafast.com.ec/js/dfAdditionalValidations1.js';
const BRANDS = new Set(['VISA','MASTER','AMEX','DINERS','DISCOVER']);
const CHECKOUT_ID = /^[A-Za-z0-9._-]{1,200}$/;
const KEY = 'cortexa.datafast.pending.v49.';
export const defaultPayer = () => ({billingCountry:'EC',shippingCountry:'EC',documentType:'IDCARD'});

export function pendingKey(userId) {
  if (typeof userId!=='string' || !UUID.test(userId)) throw new Error('Authenticated customer required');
  return KEY+userId.toLowerCase();
}
export function readPending(storage,userId) {
  const value=storage.getItem(pendingKey(userId));
  if(value===null)return null;
  // Corrupt/legacy markers are treated as unresolved, not as permission to charge.
  try {const obj=JSON.parse(value);return {id:UUID.test(obj?.id||'')?obj.id:null};}
  catch {return {id:null};}
}
export function markPending(storage,userId,id=null) {
  if(id!==null&&!UUID.test(id))throw new Error('Invalid order ID');
  storage.setItem(pendingKey(userId),JSON.stringify({id}));
}
export function clearMatchingPending(storage,userId,id) {
  if(UUID.test(id||'')&&readPending(storage,userId)?.id===id)storage.removeItem(pendingKey(userId));
}
export function moneyCents(amount) {
  if(typeof amount!=='string'||!/^\d{1,9}\.\d{2}$/.test(amount))return null;
  const [whole,fraction]=amount.split('.');
  const cents=Number(whole)*100+Number(fraction);
  return Number.isSafeInteger(cents)&&cents>0?cents:null;
}
export function validQuote(q) {
  return q?.currency==='USD'&&Number.isSafeInteger(q.amountCents)&&q.amountCents>0&&
    Number.isSafeInteger(q.netCents)&&q.netCents>=0&&Number.isSafeInteger(q.vatCents)&&q.vatCents>=0&&q.netCents+q.vatCents===q.amountCents;
}
export function validateWidgetOrder(order,expected) {
  if(!order||!UUID.test(order.id||'')||!CHECKOUT_ID.test(order.checkoutId||'')||['.','..'].includes(order.checkoutId))throw new Error('Invalid order');
  const environment=expected.production?'production':'sandbox';
  if(order.environment!==environment||order.phase!==(expected.phase2?2:1)||order.currency!=='USD')throw new Error('Environment or phase mismatch');
  const amount=moneyCents(order.amount);
  if(amount===null||(!expected.production&&amount>5000)||(expected.production&&amount!==expected.acceptedAmountCents))throw new Error('Invalid amount');
  if(expected.v53Case&&(order.v53Case!==expected.v53Case||amount!==expected.v53AmountCents||environment!=='sandbox'||order.phase!==2))throw new Error('Certification case mismatch');
  if(!expected.v53Case&&order.v53Case)throw new Error('Unexpected certification case');
  if(order.saveCard!==!!expected.saveCard)throw new Error('Registration consent mismatch');
  const brands=typeof order.brands==='string'?order.brands.trim().split(/ +/):[];
  if(!brands.length||brands.some(x=>!BRANDS.has(x))||new Set(brands).size!==brands.length)throw new Error('Invalid brands');
  const url=new URL(order.widgetUrl);
  const origin=environment==='production'?'https://eu-prod.oppwa.com':'https://eu-test.oppwa.com';
  if(url.origin!==origin||url.protocol!=='https:'||url.username||url.password||url.pathname!=='/v1/paymentWidgets.js'||
    url.hash||[...url.searchParams.keys()].length!==1||url.searchParams.get('checkoutId')!==order.checkoutId)throw new Error('Invalid widget URL');
  if(order.additionalValidationsUrl!==VALIDATION_URL||!Number.isSafeInteger(order.checkoutExpiresInSeconds)||order.checkoutExpiresInSeconds<=0||order.checkoutExpiresInSeconds>1800)throw new Error('Backend v48 widget contract required');
  return {...order,widgetUrl:url.href,brands:brands.join(' '),amountCents:amount};
}
export function validatePayer(input) {
  const value = k=>typeof input?.[k]==='string'?input[k].trim():'';
  const rules={givenName:[3,48],middleName:[2,50],surname:[3,48],phone:[7,25,/^[+0-9 ()-]+$/],
    billingStreet:[1,100],billingCountry:[2,2,/^[A-Z]{2}$/],shippingStreet:[1,100],shippingCountry:[2,2,/^[A-Z]{2}$/]};
  const payer={};
  for(const [k,[min,max,pattern]] of Object.entries(rules)){
    const v=value(k);if(v.length<min||v.length>max||/[\x00-\x1f\x7f]/.test(v)||(pattern&&!pattern.test(v)))throw new Error(k);
    payer[k]=v;
  }
  const doc=value('documentId'),type=value('documentType');
  if(type==='RUC'? !/^\d{13}$/.test(doc):type!=='IDCARD'||! /^[A-Za-z0-9]{1,10}$/.test(doc))throw new Error('documentId');
  return {...payer,documentId:doc,documentType:type};
}
export function safeResultParams(params) {
  const ids=params.getAll('datafast'),paths=params.getAll('resourcePath');
  if(ids.length!==1||!UUID.test(ids[0])||params.has('transfer')||paths.length>1)return null;
  if(paths.length&&(!/^\/v1\/checkouts\/[A-Za-z0-9._-]{1,200}\/payment$/.test(paths[0])||/\/\.{1,2}\//.test(paths[0])))return null;
  return {id:ids[0],resourcePath:paths[0]??null};
}
export function classifyResult(data,id) {
  if(!data||data.id!==id)return 'review';
  if(data.sandbox===true&&data.sandboxVerified===false&&data.paymentConfirmed===false&&data.status==='review_required'&&data.v53Case==='decline'&&data.v53ValidationClosed===true)return 'validation_closed';
  if(data.sandbox===true&&data.sandboxVerified===true&&data.paymentConfirmed===false&&data.status==='verified')return 'sandbox';
  if(data.sandbox===false&&data.sandboxVerified===false&&data.paymentConfirmed===true&&data.status==='activated')return 'activated';
  if((data.sandbox===true||data.sandbox===false)&&data.paymentConfirmed===false&&data.sandboxVerified===false){
    if(data.status==='pending')return 'pending';
    if(data.status==='declined')return 'declined';
    if(data.status==='expired')return 'expired';
  }
  return 'review';
}
export function blockedReason(error) {
  const status=error?.status??error?.response?.status;
  const msg=error?.serverMessage||error?.message||'';
  if(status===401||/session expired/i.test(msg))return 'session';
  if(status===403||status===404)return 'permission';
  if(status===400&&/^Invalid (payer|RUC|customer IP or email)/i.test(msg))return 'payer';
  if(status===409)return 'conflict';
  if(status===503&&/Certification blocked|E2E blocked|E2E requires sandbox|configuration incomplete|not configured|gateway|approved tax|quote|disabled|production unavailable/i.test(msg))return 'connection';
  return 'uncertain';
}


// Exact v48 errors thrown before a checkout row/gateway request exists.
// No broad message matching: uncertain results must remain locked for review.
const CONFIG_PRECLAIM = new Set([
  'Datafast certification checkout disabled','Datafast is disabled','Invalid Datafast environment',
  'Datafast configuration incomplete','Unapproved Datafast gateway','Datafast production not approved',
  'Production unavailable','Card brands not configured','Certification quote not configured',
  'Phase 2 merchant name not configured','Plan mapping unavailable','Plan unavailable',
  'Price unavailable','Approved tax or price unavailable','Invalid seat limit',
  'Certification blocked: isolated Phase 2 sandbox export must be enabled','Certification blocked: configure VISA only for supplied test card','Certification blocked: amount excluded by Datafast for approval','Certification blocked: invalid test tax breakdown',
  'Certification blocked: v53 tax quote not configured','Certification blocked: invalid v53 amount','Certification blocked: invalid v53 tax breakdown',
  'E2E requires sandbox','E2E blocked: sandbox-only flags, run ID and isolated database required',
  'E2E blocked: wrong database','E2E blocked: isolated run marker not provisioned',
  'E2E blocked: test plan mapping not configured','E2E blocked: test plan unavailable'
]);
const E2E_PRECLAIM_AUTH=new Set(['Certification blocked: v53 account not enabled','Certification blocked: invalid v53 customer fixture','Certification blocked: v53 run mismatch','E2E blocked: test account/team not enrolled or ownership changed','E2E blocked: incorrect admin or standard customer permissions','E2E blocked: test identity email changed']);
const E2E_PRECLAIM_CONFLICT=new Set(['Certification blocked: v53 case unavailable','E2E blocked: verify test account email first','E2E blocked: confirm sandbox test identity first','E2E blocked: test account requires no prior payment or active subscription']);
const E2E_REVIEW=new Set(['E2E blocked: order belongs to a different isolated run','E2E blocked: verified sandbox order and frozen quote required','E2E evidence requires review','E2E order already linked; reconciliation required','E2E test plan changed']);
export function e2eDependency(error) {
  const msg=error?.serverMessage||error?.message||'';
  if(typeof msg!=='string')return '';
  return (((msg.startsWith('E2E blocked:')||msg.startsWith('Certification blocked:'))&&CONFIG_PRECLAIM.has(msg))||E2E_PRECLAIM_AUTH.has(msg)||E2E_PRECLAIM_CONFLICT.has(msg)||E2E_REVIEW.has(msg)||msg==='E2E requires sandbox')?msg:'';
}
export function safePreclaimRejection(error) {
  const status=error?.status??error?.response?.status;
  const msg=error?.serverMessage||error?.message||'';
  return (status===503&&CONFIG_PRECLAIM.has(msg)) || (status===403&&E2E_PRECLAIM_AUTH.has(msg)) || (status===409&&E2E_PRECLAIM_CONFLICT.has(msg)) ||
    (status===400&&(['Certification blocked: v53 case not enabled','Certification blocked: v53 registration consent mismatch'].includes(msg)||/^(Invalid payer (givenName|middleName|surname|phone|billingStreet|billingCountry|shippingStreet|shippingCountry|documentId)|Invalid RUC|Invalid customer IP or email)$/.test(msg)));
}

// Never apply the sandbox continuation rule to a production result.
export function mayContinueDatafastAccount(result,fresh,pending) {
  if(pending || !fresh?.id) return false;
  if(fresh.emailVerifiedAt) return true;
  return result?.sandbox===true && result?.sandboxVerified===true && result?.sandboxActivated===true && result?.paymentConfirmed===false &&
    result?.testActivation?.emailVerificationMode==='operator_confirmed_sandbox_identity' && !!result?.testActivation?.subscriptionId &&
    !fresh.paymentConfirmedAt && fresh.paymentStatus==='active' && fresh.accountStatus==='active';
}
