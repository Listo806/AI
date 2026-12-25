import {UUID} from './datafastCheckoutFlow.mjs';

// Only this exact internal result path may contain a query in sign-in's next.
// Provider callback parameters, tracking, arbitrary query keys and fragments
// are never forwarded through the login URL.
export function datafastResultReturn(prefix,id) {
  if(!['','/es','/es-ec','/pt'].includes(prefix)||!UUID.test(id||''))return null;
  return `${prefix}/checkout/success?datafast=${id}`;
}
export function safeDatafastReturn(raw) {
  if(typeof raw!=='string')return null;
  const m=raw.match(/^(\/(?:es-ec|es|pt))?\/checkout\/success\?datafast=([a-f0-9-]+)$/i);
  return m?datafastResultReturn(m[1]||'',m[2]):null;
}
// Preserve only an exact global checkout path and optional annual/review
// selectors through authentication. No arbitrary next query or external URL.
export function safeV54CheckoutReturn(raw){
  if(typeof raw!=='string')return null;
  const m=/^(\/(?:es\/|pt\/)?checkout)\?([^#]+)$/.exec(raw);
  if(!m)return null;
  const p=new URLSearchParams(m[2]);
  if([...p.keys()].some(k=>!['billing','review'].includes(k))||
     ['billing','review'].some(k=>p.getAll(k).length>1)||
     (p.has('billing')&&p.get('billing')!=='annual')||
     (p.has('review')&&!UUID.test(p.get('review')||'')))return null;
  return m[1]+'?'+p.toString();
}
export function signInNext(raw) {
  return safeDatafastReturn(raw)||safeV54CheckoutReturn(raw)||(/^\/[A-Za-z0-9][A-Za-z0-9/_-]*$/.test(String(raw||''))?String(raw):'/dashboard');
}
export function datafastReauthRequested(params) {
  return params.getAll('next').length===1&&params.getAll('datafastReauth').length===1&&params.get('datafastReauth')==='1'&&!!safeDatafastReturn(params.get('next'));
}
export function datafastSignInUrl(prefix,id) {
  const next=datafastResultReturn(prefix,id);
  return next?`${prefix}/sign-in?next=${encodeURIComponent(next)}&datafastReauth=1`:`${prefix}/sign-in`;
}

export const POST_PAYMENT_COUNTS=Object.freeze({
  paid_subscriptions:1,paid_payments:1,test_events:1,live_events:0,
  analytics_first_paid:1,analytics_active_subscriptions:1,
});
// UI only: the server is always authoritative. A malformed evidence response
// or a result referring to a different order/subscription cannot show PASS.
export function inspectPostPaymentEvidence(evidence,orderId,subscriptionId) {
  if(!UUID.test(orderId||'')||!UUID.test(subscriptionId||'')||
     evidence?.id!==orderId||evidence.subscription_id!==subscriptionId||
     evidence.sandbox!==true||evidence.status!=='verified'||
     evidence.currency!=='USD'||!UUID.test(evidence.payment_id||'')||
     evidence.trackingDestination!=='isolated_test_sink')return null;
  const counts=Object.entries(POST_PAYMENT_COUNTS).map(([name,expected])=>({name,expected,actual:evidence[name]}));
  if(counts.some(r=>!Number.isSafeInteger(r.actual)||r.actual<0))return null;
  return {counts,pass:counts.every(r=>r.actual===r.expected)};
}
