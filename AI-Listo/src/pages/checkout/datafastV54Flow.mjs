import {validQuote,validateWidgetOrder} from './datafastCheckoutFlow.mjs';

export const V54_PRICE={monthly:15700,annual:80400};
export const v54Money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
export function v54Route(pathname,params,enabled,storedPlan=''){
  // Exact locale paths. Never intercept Ecuador or other products. Invalid Solo sources fail closed in the new screen.
  if(enabled!==true||!/^\/(?:es\/|pt\/)?checkout\/?$/.test(pathname))return false;
  const plan=(params.get('plan')||storedPlan||'').trim().toLowerCase();
  return ['solo','pro'].includes(plan);
}
export function v54Offer(params){
  if(['plan','billing','source','payment'].some(k=>params.getAll(k).length>1))return null;
  const plan=params.get('plan')||'solo', billing=params.get('billing')||'monthly', source=params.get('source')||'direct-paid';
  if(!['solo','pro'].includes(plan)||!Object.hasOwn(V54_PRICE,billing)||source!=='direct-paid'||(params.has('payment')&&params.get('payment')!=='datafast'))return null;
  return {planKey:'solo',billing,source,displayAmountCents:V54_PRICE[billing]};
}
export function validateV54Quote(q,offer) {
  if(!offer||!validQuote(q)||q.displayAmountCents!==offer.displayAmountCents||!['sandbox','production'].includes(q.mode)||
    (q.mode==='sandbox'?q.amountCents!==312||q.brands!=='VISA':q.amountCents!==offer.displayAmountCents)||
    !/^(VISA|MASTER)( (VISA|MASTER))?$/.test(q.brands||'')||new Set(q.brands.split(' ')).size!==q.brands.split(' ').length)return null;
  return q;
}
export function validateV54Order(order,quote){
  const o=validateWidgetOrder(order,{production:quote.mode==='production',phase2:true,acceptedAmountCents:quote.amountCents,saveCard:false});
  if(o.amountCents!==quote.amountCents||o.brands!==quote.brands)throw new Error('Quote mismatch');
  return o;
}
