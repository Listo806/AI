// Independent sample-only admin billing preview. All writes mutate memory.
// Never import payment APIs, credentials, or live customer data here.
const clone=x=>JSON.parse(JSON.stringify(x));
const utcDay=(offset=0)=>{let d=new Date();d.setUTCDate(d.getUTCDate()+offset);return d.toISOString().slice(0,10);};
const statusKeys=["scheduled","paid","failed","past_due","canceled","rescheduled"];
let rows=[],refunds=[];
export function resetDemoBillingCalendar(){
 const seed=[
  ["Acme Labs Inc.",127,"scheduled",0],["Blue Ridge Co.",297,"paid",0],
  ["Crestview Media",157,"failed",0],["Delta Systems",497,"past_due",0],
  ["Atlas Retail",765,"scheduled",2],["Verde Consulting",146.05,"paid",-3],
  ["Northstar Studio",397,"paid",-6]
 ];
 rows=seed.map(([customerName,expectedAmount,status,offset],i)=>{const date=utcDay(offset),id="sample-payment-"+(i+1);return {id,entryId:id,customerId:"demo-customer-"+i,customerName,billingEmail:"billing"+i+"@example.invalid",subscriptionId:"sample-subscription-"+i,date,billingAt:date+"T12:00:00.000Z",expectedAmount,currency:"USD",status,source:status==="paid"?"payment":"subscription",provider:"nuvei",planName:i%2?"Business":"Solo",planPriceLabel:"$"+expectedAmount+"/month",rescheduleEligible:["scheduled","rescheduled"].includes(status),reminderEligible:["scheduled","rescheduled","failed","past_due"].includes(status),retryEligible:false};});
 refunds=rows.filter(r=>r.status==="paid").map((r,i)=>({id:"demo-tx-"+i,transactionId:"SAMPLE-TXN-00"+(i+1),customerId:r.customerId,customerName:r.customerName,customerEmail:r.billingEmail,createdAt:r.billingAt,kind:"activation",status:"success",amount:r.expectedAmount,currency:"USD",refundedAmount:0,refundEligible:true,reference:"Sample receipt"}));
}
resetDemoBillingCalendar();
const envelope=x=>({apiVersion:"46.1",readAt:new Date().toISOString(),...x});
const find=(id,date)=>{const row=rows.find(r=>r.entryId===id&&(!date||r.date===date));if(!row)throw Error("Sample payment changed; select it again.");return row;};
export default {
 month:async month=>{const monthRows=rows.filter(r=>r.date.startsWith(month)), dates=[...new Set(monthRows.map(r=>r.date))];return envelope({days:dates.map(date=>{const items=monthRows.filter(r=>r.date===date),amount=items.reduce((n,r)=>n+r.expectedAmount,0);return {date,customerCount:items.length,amount,expectedAmount:amount,amounts:{USD:amount},currency:"USD",statuses:[...new Set(items.map(r=>r.status))]};}),previousBillingDate:null,nextBillingDate:null});},
 overview:async month=>envelope({monthlyRevenue:rows.filter(r=>r.status==="paid"&&r.date.startsWith(month)).reduce((n,r)=>n+r.expectedAmount,0),activeSubscriptions:rows.filter(r=>r.status!=="canceled").length,mrrForecast:rows.filter(r=>["scheduled","rescheduled"].includes(r.status)).reduce((n,r)=>n+r.expectedAmount,0),failedPayments:rows.filter(r=>r.status==="failed").length,churnRate:0}),
 day:async(date,{page=1,limit=7,status,search}={})=>{const all=rows.filter(r=>r.date===date),filtered=all.filter(r=>(!status||r.status===status)&&(!search||r.customerName.toLowerCase().includes(String(search).toLowerCase())));return envelope({summary:Object.fromEntries(statusKeys.map(k=>[k,{count:all.filter(r=>r.status===k).length}])),customers:clone(filtered.slice((page-1)*limit,page*limit)),total:filtered.length,page,totalPages:Math.max(1,Math.ceil(filtered.length/limit))});},
 reminderPreview:async(id,date)=>{const r=find(id,date);if(!r.reminderEligible)throw Error("Sample reminder unavailable.");return clone(r);},
 sendEntryReminder:async(id,p)=>{const r=find(id,p.date);if(!r.reminderEligible||!p.subject?.trim()||!p.message?.trim())throw Error("Sample reminder unavailable.");return {sent:true,status:"sent",simulated:true};},
 reschedule:async(subId,p)=>{const r=find(p.entryId,p.date);if(r.subscriptionId!==subId||!r.rescheduleEligible||!(Date.parse(p.nextBilledAt)>Date.now()))throw Error("Choose a future date for this sample payment.");r.date=p.nextBilledAt.slice(0,10);r.billingAt=p.nextBilledAt;r.status="rescheduled";return {success:true,confirmed:true,nextBilledAt:r.billingAt,simulated:true};},
 customerDetail:async id=>{const r=rows.find(x=>x.customerId===id);if(!r)throw Error("Sample customer not found.");return {customer:{name:r.customerName,email:r.billingEmail,status:r.status,plan_label:r.planName},subscription:{plan:r.planName,status:r.status,nextBillingDate:r.billingAt},payments:clone(refunds.filter(x=>x.customerId===id).map(x=>({...x,created_at:x.createdAt}))),...clone(r)};},
 changeCustomerPlan:async(id,p)=>{const r=rows.find(x=>x.customerId===id);if(!r)throw Error("Sample customer not found.");r.planName=String(p.plan||"Solo");return {success:true,simulated:true};},
 pauseSubscription:async()=>({success:true,simulated:true}),cancelSubscription:async()=>({success:true,simulated:true}),
 retryPayment:async()=>({success:true,simulated:true})
};
export async function nuveiRefundTransactions({userId,search,offset=0,limit=25}={}){
 const list=refunds.filter(r=>(!userId||r.customerId===userId)&&(!search||JSON.stringify(r).toLowerCase().includes(String(search).toLowerCase())));return {data:clone(list.slice(offset,offset+limit)),total:list.length};
}
export async function nuveiRefund(transactionId,amount){
 const r=refunds.find(x=>x.transactionId===transactionId);
 if(!r||!r.refundEligible||Number(amount)!==Number((r.amount-r.refundedAmount).toFixed(2)))throw Error("Sample refund unavailable.");
 r.refundedAmount=r.amount;r.refundEligible=false;r.status="refunded";
 return {ok:true,message:"Refund simulated — no money moved."};
}
