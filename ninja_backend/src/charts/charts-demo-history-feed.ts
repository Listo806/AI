import type { Quote } from './charts-demo-execution';
export function parseHistory(symbol:string,raw:unknown):Quote[] {
 const obj=raw as any; const rows=Array.isArray(raw)?raw:obj?.ticks??obj?.data;
 if(!Array.isArray(rows)||rows.length>1000)throw new Error('Unexpected history response');
 return rows.map((r:any)=>{
  if(!r|| (r.symbol!==undefined&&r.symbol!==symbol.replace('/','')&&r.symbol!==symbol))throw new Error('Unexpected symbol');
  const bid=Number(r.bid),ask=Number(r.ask),timestamp=typeof r.timestamp==='string'?Date.parse(r.timestamp):NaN;
  if(r.bid==null||r.ask==null||!Number.isFinite(bid)||!Number.isFinite(ask)||bid<=0||ask<bid||!Number.isFinite(timestamp)||timestamp>Date.now())throw new Error('Invalid historical tick');
  return {symbol,bid,ask,timestamp,stale:typeof r.stale==='boolean'?r.stale:undefined,marketState:typeof r.marketState==='string'?r.marketState:undefined};
 }).sort((a,b)=>a.timestamp-b.timestamp);
}
export async function fetchDemoHistory(symbol:string):Promise<Quote[]> {
 if(!/^[A-Z0-9]+(?:\/[A-Z0-9]+)?$/.test(symbol))throw new Error('Invalid symbol');
 const response=await fetch(`https://biquote.io/api/${symbol.replace('/','')}/history?count=1000`,{signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok)throw new Error(`History HTTP ${response.status}`);
 return parseHistory(symbol,await response.json());
}
