import { approvedEntrySpec } from './charts-demo-instrument-approval';
import { Instrument } from './charts-demo-execution';
export function practiceTestSpec(row:any,account:any,env:Record<string,string|undefined>,now:number):Instrument|null {
 if(env.CHARTS_DEMO_TEST_MODE!=='staging'||env.CHARTS_DEMO_CHALLENGE_EXECUTION_ENABLED!=='false'||env.CHARTS_DEMO_CHALLENGE_ENROLLMENT_ENABLED!=='false'||env.CHARTS_DEMO_VERIFIED_PASS_ENABLED!=='false')return null;
 if(account?.account_type!=='practice'||!env.CHARTS_DEMO_TEST_ACCOUNT_ID||account.id!==env.CHARTS_DEMO_TEST_ACCOUNT_ID||row?.symbol!=='USDJPY'||row.enabled!==false)return null;
 const start=Date.parse(env.CHARTS_DEMO_TEST_FROM||''),end=Date.parse(env.CHARTS_DEMO_TEST_UNTIL||'');
 if(!(start<=now&&now<end&&end-start<=8*3600000))return null;
 const from=new Date(start).toISOString(),until=new Date(end).toISOString();
 const s=approvedEntrySpec({...row,enabled:true,specification:{...row.specification,instrumentType:'forex',marginModel:'notional-leverage',minVolume:.01,maxVolume:100,volumeStep:.01,sessionPolicy:'provider-confirmed',specificationSource:'Client approved simulation contract',feedVerificationReference:'Staging live quote validation required',calendarSource:'Operator test window only; not provider calendar',approvalReference:'Client approved core contract',calendar:{approved:true,validFrom:from,validUntil:until,windows:[{start:from,end:until}]},openStates:['open'],challengeSizing:null}},Number(account.leverage));
 return {...s,sessionPolicy:'staging-test-only',practiceTestAccount:account.id} as Instrument;
}
