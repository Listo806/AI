import { Quote } from './charts-demo-execution';
/** Reuses the provider endpoint and symbol mapping from worker/quotes.js. */
async function fetchProviderQuotes(symbols:string[]):Promise<Quote[]> {
 if(!symbols.length||symbols.length>10||symbols.some(s=>! /^[A-Z0-9]+(?:\/[A-Z0-9]+)?$/.test(s)))throw new Error('Invalid symbol batch');
 const url=new URL('https://biquote.io/api/latest');
 symbols.forEach(s=>url.searchParams.append('symbols',s.replace('/','')));
 const response=await fetch(url,{signal:AbortSignal.timeout(15000),redirect:'error'});
 if(!response.ok)throw new Error('Quote provider unavailable');
 const raw=await response.json();const rows=Array.isArray(raw)?raw:raw?.ticks||raw?.data||Object.values(raw||{});
 if(!Array.isArray(rows))throw new Error('Invalid quote response');
 return rows.flatMap((q:any)=>{const symbol=symbols.find(s=>s.replace('/','')===q?.symbol);const bid=Number(q?.bid),ask=Number(q?.ask),timestamp=Date.parse(q?.timestamp);return symbol&&Number.isFinite(bid)&&Number.isFinite(ask)&&bid>0&&ask>=bid&&Number.isFinite(timestamp)?[{symbol,bid,ask,timestamp,stale:q.stale,marketState:q.marketState}]:[];});
}

// Coalesce concurrent requests without extending quote lifetime or fabricating missing symbols.
type Waiter={symbols:string[];resolve:(q:Quote[])=>void;reject:(e:unknown)=>void};
const lastQuotes=new Map<string,Quote>();
// Display only: never used by the execution feed.
export async function fetchValuationQuote(symbol:string):Promise<Quote>{
 try{await fetchDemoQuotes([symbol]);}catch{/* use last provider observation if available */}
 const q=lastQuotes.get(symbol),now=Date.now();
 if(!q||q.timestamp>now||now-q.timestamp>7*86400000)throw Error('No recent provider valuation quote');
 return {...q};
}
let queued:Waiter[]=[];
let scheduled=false;
export function fetchDemoQuotes(symbols:string[]):Promise<Quote[]> {
 if(!symbols.length||symbols.length>10||symbols.some(s=>! /^[A-Z0-9]+(?:\/[A-Z0-9]+)?$/.test(s)))return Promise.reject(new Error('Invalid symbol batch'));
 return new Promise((resolve,reject)=>{
  queued.push({symbols:[...symbols],resolve,reject});
  if(!scheduled){scheduled=true;queueMicrotask(()=>void flush());}
 });
}
async function flush(){
 const batch=queued;queued=[];scheduled=false;
 const symbols=[...new Set(batch.flatMap(w=>w.symbols))];
 const chunks:string[][]=[];for(let i=0;i<symbols.length;i+=10)chunks.push(symbols.slice(i,i+10));
 const results=await Promise.allSettled(chunks.map(fetchProviderQuotes));
 for(const r of results)if(r.status==='fulfilled')for(const q of r.value){
  if(q.timestamp<=Date.now()&&q.timestamp>=(lastQuotes.get(q.symbol)?.timestamp??0))lastQuotes.set(q.symbol,q);
 }
 for(const w of batch){
  const relevant=results.filter((_,i)=>chunks[i].some(s=>w.symbols.includes(s)));
  const failure=relevant.find(r=>r.status==='rejected');
  if(failure&&failure.status==='rejected'){w.reject(failure.reason);continue;}
  w.resolve(relevant.flatMap(r=>r.status==='fulfilled'?r.value:[]).filter(q=>w.symbols.includes(q.symbol)));
 }
}
