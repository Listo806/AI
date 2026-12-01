import { validateInstrument, Instrument } from './charts-demo-execution';
const core:Record<string,readonly [number,number,number,number,string,string]>={USDJPY:[100000,.001,100,3,'USD','JPY'],GBPJPY:[100000,.001,100,3,'GBP','JPY'],XAUUSD:[100,.01,1,2,'XAU','USD'],XAGUSD:[5000,.001,5,3,'XAG','USD']};
const reference=(v:unknown)=>typeof v==='string'&&v.trim().length>0&&v.length<=1000;
/** Only new exposure is gated here; existing position liquidation retains its execution snapshot. */
export function approvedEntrySpec(row:any,leverage:number):Instrument {
 const s=row?.specification;
 if(!row)throw Error('Instrument configuration missing');
 if(row.enabled!==true)throw Error('Instrument disabled: activation pending');
 if(s?.approved!==true)throw Error('Instrument contract approval missing');
 if(s.sessionPolicy!=='provider-confirmed')throw Error('Instrument trading calendar approval missing');
 if(s.swapPolicy!=='none'||s.commissionPerLotPerSide!==0)throw Error('Instrument cost settings not approved');
 if(!['forex','cfd','crypto'].includes(s.instrumentType)||s.marginModel!=='notional-leverage')throw Error('Unsupported instrument or margin model');
 if(!reference(s.specificationSource)||!reference(s.feedVerificationReference)||!reference(s.calendarSource)||!reference(s.approvalReference))throw Error('Instrument evidence missing');
 if(s.minVolume!==.01||s.maxVolume!==100||s.volumeStep!==.01)throw Error('Unsupported approved volume limits');
 const expected=core[String(row.symbol).replace('/','')];
 if(expected&&[s.contractSize,s.tickSize,s.tickValue,s.pricePrecision,s.baseCurrency,s.quoteCurrency].some((v,i)=>v!==expected[i]))throw Error('Approved core specification changed');
 if(expected&&((expected[5]==='JPY'&&s.instrumentType!=='forex')||(expected[5]==='USD'&&s.instrumentType!=='cfd')))throw Error('Unsupported core product classification');
 const result={...s,symbol:row.symbol,enabled:true,leverage,maxQuoteAgeMs:10000};validateInstrument(result);return result;
}
export function approvedExposure(spec:any):boolean {
 const s=spec?.challengeSizing;
 return ['forex','cfd','crypto'].includes(spec?.instrumentType)&&s?.approved===true&&s.method==='approved-risk-unit'&&reference(s.approvalReference)&&typeof s.standardEquivalentPerLot==='number'&&Number.isFinite(s.standardEquivalentPerLot)&&s.standardEquivalentPerLot>0;
}
