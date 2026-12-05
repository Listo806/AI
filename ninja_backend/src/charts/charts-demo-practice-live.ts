import { Instrument, validateInstrument } from './charts-demo-execution';
import { sessionOpen } from './charts-demo-calendar';
const core:Record<string,readonly [number,number,number,number,string,string]>={USDJPY:[100000,.001,100,3,'USD','JPY'],GBPJPY:[100000,.001,100,3,'GBP','JPY'],XAUUSD:[100,.01,1,2,'XAU','USD'],XAGUSD:[5000,.001,5,3,'XAG','USD'],BTCUSDT:[1,.001,.001,3,'BTC','USDT']};
const policy='practice-provider-state-pilot';
export function practiceLiveSpec(row:any,account:any,env:Record<string,string|undefined>):Instrument|null {
 if((env.CHARTS_DEMO_PRACTICE_ALL_ACCOUNTS_ENABLED!=='true'&&(env.CHARTS_DEMO_PRACTICE_PILOT_ENABLED!=='true'||!env.CHARTS_DEMO_PRACTICE_PILOT_ACCOUNT_ID||account?.id!==env.CHARTS_DEMO_PRACTICE_PILOT_ACCOUNT_ID))||env.CHARTS_DEMO_BACKGROUND_ENABLED!=='true'||env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='false'||env.CHARTS_DEMO_CHALLENGE_ENROLLMENT_ENABLED!=='false'||env.CHARTS_DEMO_VERIFIED_PASS_ENABLED!=='false'||account?.account_type!=='practice')return null;
 if(row?.enabled!==false||!Object.prototype.hasOwnProperty.call(core,row.symbol))return null;
 if(row.symbol==='BTCUSDT'&&env.CHARTS_DEMO_PRACTICE_CRYPTO_ENABLED!=='true')return null;
 const s=row.specification, expected=core[row.symbol];
 if(row.symbol==='BTCUSDT'&&s.demoConversionPolicy!=='fixed-usdt-usd-parity')throw Error('Practice crypto conversion policy missing');
 if(s?.approved!==true||s.swapPolicy!=='none'||s.commissionPerLotPerSide!==0||[s.contractSize,s.tickSize,s.tickValue,s.pricePrecision,s.baseCurrency,s.quoteCurrency].some((v,i)=>v!==expected[i]))throw Error('Practice contract specification mismatch');
 const leverage=Number(account.leverage);if(![1,10,20,30,50,100,200,500].includes(leverage))throw Error('Invalid practice leverage');
 const result={...s,symbol:row.symbol,enabled:true,leverage,minVolume:.01,maxVolume:100,volumeStep:.01,maxQuoteAgeMs:10000,sessionPolicy:policy,calendar:null,openStates:['open'],challengeSizing:null};validateInstrument(result);return result;
}
// A pilot does not claim calendar coverage. Every execution still requires a fresh explicit open quote.
export function executionSessionOpen(s:any,now:number):boolean {return s?.sessionPolicy===policy ? Number.isFinite(now) : sessionOpen(s?.calendar,now);}
export function isPracticePilot(s:any):boolean{return s?.sessionPolicy===policy;}
// Preserve risk reduction for previously opened pilot positions even if new entries are switched off.
export function validatePilotSnapshot(row:any,s:any):void {
 const expected=core[s.symbol], current=row?.specification;
 if(!expected||row?.symbol!==s.symbol||current?.approved!==true||current.swapPolicy!=='none'||current.commissionPerLotPerSide!==0||[current.contractSize,current.tickSize,current.tickValue,current.pricePrecision,current.baseCurrency,current.quoteCurrency].some((v,i)=>v!==expected[i])||[s.contractSize,s.tickSize,s.tickValue,s.pricePrecision,s.baseCurrency,s.quoteCurrency].some((v,i)=>v!==expected[i]))throw Error('Practice contract approval unavailable');
 if(s.symbol==='BTCUSDT'&&(current.demoConversionPolicy!=='fixed-usdt-usd-parity'||s.demoConversionPolicy!==current.demoConversionPolicy))throw Error('Practice crypto conversion policy mismatch');
 s.openStates=['open'];validateInstrument(s);
}
