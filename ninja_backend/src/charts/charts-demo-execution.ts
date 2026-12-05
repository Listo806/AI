import { Decimal } from './charts-demo-decimal';
const D=Decimal.of;
/** Pure execution primitives. No broker calls or client-supplied execution prices. */
export type Side = 'buy' | 'sell';
export type Quote = {symbol:string; bid:number; ask:number; timestamp:number; stale?:boolean; marketState?:string};
export type Instrument = {symbol:string; enabled:boolean; contractSize:number; tickSize:number; tickValue:number; minVolume:number; maxVolume:number; volumeStep:number; leverage:number; commissionPerLotPerSide:number; quoteCurrency:string; baseCurrency?:string; maxQuoteAgeMs:number; pricePrecision:number; demoConversionPolicy?:string; sessionPolicy?:string};
function requireValid(ok:boolean, message:string): asserts ok { if(!ok) throw new Error(message); }
const positive=(n:number)=>Number.isFinite(n)&&n>0;
const aligned=(n:number,step:number)=>Math.abs(n/step-Math.round(n/step))<1e-7;
export function validateInstrument(s:Instrument) {
 requireValid(s.enabled===true,'Instrument disabled');
 requireValid([s.contractSize,s.tickSize,s.tickValue,s.minVolume,s.maxVolume,s.volumeStep,s.leverage,s.maxQuoteAgeMs].every(positive),'Incomplete instrument specification');
 requireValid(s.minVolume<=s.maxVolume&&aligned(s.minVolume,s.volumeStep)&&aligned(s.maxVolume,s.volumeStep),'Invalid volume configuration');
 requireValid(Number.isInteger(s.pricePrecision)&&s.pricePrecision>=0&&s.pricePrecision<=8&&aligned(s.tickSize,10**-s.pricePrecision),'Invalid price precision');
 requireValid(Number.isFinite(s.commissionPerLotPerSide)&&s.commissionPerLotPerSide>=0,'Missing commission configuration');
 requireValid((['USD','JPY'].includes(s.quoteCurrency)||(s.symbol==='BTCUSDT'&&s.quoteCurrency==='USDT'&&s.sessionPolicy==='practice-provider-state-pilot'&&s.demoConversionPolicy==='fixed-usdt-usd-parity')),'Currency conversion not configured');
 requireValid(Math.abs(s.tickValue-s.contractSize*s.tickSize)<1e-8,'Unsupported tick value model');
}
export function validateQuote(q:Quote,s:Instrument,now:number,sessionOpen:boolean,openStates:readonly string[]) {
 validateInstrument(s);
 requireValid(q.marketState!=='closed','Market closed');
 requireValid(sessionOpen&&openStates.length>0&&typeof q.marketState==='string'&&openStates.includes(q.marketState),'Trading session unavailable');
 requireValid(q.symbol===s.symbol&&positive(q.bid)&&positive(q.ask)&&q.ask>=q.bid&&aligned(q.bid,s.tickSize)&&aligned(q.ask,s.tickSize),'Invalid bid/ask');
 requireValid(q.stale===false&&Number.isFinite(q.timestamp)&&q.timestamp<=now&&now-q.timestamp<=s.maxQuoteAgeMs,'Stale or unverified quote');
}
export function validateVolume(v:number,s:Instrument){requireValid(positive(v)&&v>=s.minVolume&&v<=s.maxVolume&&aligned(v,s.volumeStep),'Invalid volume');}
export function executionPrice(side:Side,q:Quote,closing=false){requireValid(side==='buy'||side==='sell','Invalid side');return (side==='buy')!==closing?q.ask:q.bid;}
export function validateProtection(side:Side,reference:number,sl:number|null,tp:number|null,s:Instrument){
 for(const p of [sl,tp])if(p!==null)requireValid(positive(p)&&aligned(p,s.tickSize),'Invalid protection price');
 requireValid(sl===null||(side==='buy'?sl<reference:sl>reference),'Invalid stop loss');
 requireValid(tp===null||(side==='buy'?tp>reference:tp<reference),'Invalid take profit');
}
export function pendingTriggered(side:Side,kind:'limit'|'stop',price:number,q:Quote){const p=executionPrice(side,q);return kind==='limit'?(side==='buy'?p<=price:p>=price):(side==='buy'?p>=price:p<=price);}
export function protectionTriggered(side:Side,sl:number|null,tp:number|null,q:Quote):'sl'|'tp'|null{const p=executionPrice(side,q,true);if(sl!==null&&(side==='buy'?p<=sl:p>=sl))return 'sl';if(tp!==null&&(side==='buy'?p>=tp:p<=tp))return 'tp';return null;}
export type Conversion = { usdJpy?: Quote };
function jpyRate(c:Conversion, amount:Decimal, now:number){
 const q=c.usdJpy;
 requireValid(!!q && q.symbol==='USDJPY' && positive(q.bid) && positive(q.ask) && q.ask>=q.bid && q.stale===false && Number.isFinite(q.timestamp) && q.timestamp<=now && now-q.timestamp<=10000,'JPY conversion unavailable');
 return amount.div(D(amount.n>=0n?q!.ask:q!.bid));
}
export function grossProfit(side:Side,entry:number,exit:number,volume:number,s:Instrument,c:Conversion={},now=Date.now()){
 const raw=(side==='buy'?D(exit).sub(D(entry)):D(entry).sub(D(exit))).mul(D(volume)).mul(D(s.contractSize));
 return (s.quoteCurrency==='JPY'?jpyRate(c,raw,now):raw).number();
}
export function margin(price:number,volume:number,s:Instrument,c:Conversion={},now=Date.now()){
 const units=D(volume).mul(D(s.contractSize)); const notional=D(price).mul(units);
 return (s.quoteCurrency==='JPY'?(s.baseCurrency==='USD'?units:D(0).sub(jpyRate(c,D(0).sub(notional),now))):notional).div(D(s.leverage)).number();
}
export function accountValues(balance:number,positions:{side:Side;entry:number;volume:number;instrument:Instrument;quote:Quote;conversion?:Conversion}[],now=Date.now()){
 let profit=D(0),used=D(0);
 for(const p of positions){profit=profit.add(D(grossProfit(p.side,p.entry,executionPrice(p.side,p.quote,true),p.volume,p.instrument,p.conversion,now)));used=used.add(D(margin((p.quote.bid+p.quote.ask)/2,p.volume,p.instrument,p.conversion,now)));}
 const unrealizedProfit=profit.number(),usedMargin=used.number(),equity=D(balance).add(profit).number();return {balance,equity,unrealizedProfit,usedMargin,freeMargin:D(equity).sub(used).number(),marginLevel:usedMargin>0?equity/usedMargin*100:null};
}
