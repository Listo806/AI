import {validQuote,validateWidgetOrder} from './datafastCheckoutFlow.mjs';

export const V54_PRICE={monthly:15700,annual:80400};
export const v54Money=cents=>new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(cents/100);
const GLOBAL_CHECKOUT=/^\/(?:es\/|pt\/)?checkout\/?$/;
const otherProduct=params=>params.has('addon')||params.has('workspace')||params.get('origin')==='listoqasa_real_estate_crm';
export function v54Route(pathname,params,enabled,_storedPlan=''){
  // The clean public path is the global Plan by default, regardless of stale
  // browser selections. Explicit other offers stay on their existing path.
  if(enabled!==true||!GLOBAL_CHECKOUT.test(pathname)||otherProduct(params))return false;
  if(!params.has('plan'))return true;
  const plans=params.getAll('plan');
  return plans.some(p=>['','solo','pro'].includes(p.trim().toLowerCase()));
}
// Normalize only valid global Plan links. Do not strip an invalid/conflicting
// query and inadvertently turn it into an authorized monthly checkout.
export function v54PublicLocation(pathname,params,enabled){
  if(!v54Route(pathname,params,enabled)||!v54Offer(params))return null;
  const next=new URLSearchParams(params);
  next.delete('plan');
  if(next.get('billing')==='monthly')next.delete('billing');
  if(next.get('source')==='direct-paid')next.delete('source');
  if(next.get('payment')==='datafast')next.delete('payment');
  const clean=pathname.replace(/\/$/,'');
  if(next.toString()===params.toString()&&clean===pathname)return null;
  return clean+(next.size?'?'+next.toString():'');
}
export function v54Offer(params){
  if(otherProduct(params)||['plan','billing','source','payment'].some(k=>params.getAll(k).length>1))return null;
  const plan=params.get('plan')??'solo', billing=params.get('billing')??'monthly', source=params.get('source')??'direct-paid';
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
