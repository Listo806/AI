// In-memory sample records only. Documents store metadata, never file bytes.
const date=()=>new Date().toISOString();
const day=(offset=0)=>{const d=new Date();d.setDate(d.getDate()+offset);return d.toISOString().slice(0,10);};
const lastMonth=()=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth()-1,15,12).toISOString();};
const clone=x=>JSON.parse(JSON.stringify(x));
const norm=x=>String(x||'').trim().toLowerCase().replace(/[ _-]+/g,'_');
const seed=()=>({Policies:[
 {id:'p1',policyNumber:'POL-1042',holderName:'Maya Chen',policyType:'Business',carrierId:'ca1',carrierName:'Sample Mutual',premium:1200,status:'Active',createdAt:date(),coverageStart:day(-340),coverageEnd:day(8),nextBilling:day(8),agentName:'Alex Morgan'},
 {id:'p2',policyNumber:'POL-1043',holderName:'Diego Alvarez',policyType:'Property',carrierId:'ca1',carrierName:'Sample Mutual',premium:850,status:'Active',createdAt:lastMonth(),coverageStart:day(-60),coverageEnd:day(305),nextBilling:day(5),agentName:'Sam Rivera'}],
 Claims:[{id:'cl1',claimNumber:'CLM-201',policyId:'p1',policyNumber:'POL-1042',claimType:'Property',claimedAmount:450,status:'Open',createdAt:date(),filedDate:day()}],
 Quotes:[],Renewals:[],Carriers:[{id:'ca1',name:'Sample Mutual',email:'carrier@example.invalid',status:'Active'}],Commissions:[],Documents:[]});
let db=seed(),seq=100;
export function resetInsuranceDemo(){db=seed();seq=100;}
const filter=(rows,q)=>rows.filter(r=>JSON.stringify(r).toLowerCase().includes(String(q||'').toLowerCase()));
const inPeriod=(r,p)=>{if(!p||p==='all')return true;const n=new Date(),d=new Date(r.createdAt);if(p==='last_30_days')return d>=new Date(n.getTime()-30*86400000)&&d<=n;const start=new Date(n.getFullYear(),n.getMonth()-(p==='last_month'?1:0),1);return d>=start&&d<new Date(start.getFullYear(),start.getMonth()+1,1);};
const sum=(rows,key)=>rows.reduce((a,r)=>a+Number(r[key]||0),0);
const breakdown=(rows,key)=>{const counts={};rows.forEach(r=>{const k=r[key]||'Other';counts[k]=(counts[k]||0)+1;});return Object.entries(counts).map(([type,count])=>({type,count,percent:Math.round(count/rows.length*100)}));};
const keys={Policies:'Policy',Claims:'Claim',Quotes:'Quote',Renewals:'Renewal',Carriers:'Carrier',Commissions:'Commission',Documents:'Document'};
const api={};
for(const [plural,singular] of Object.entries(keys)){
 api['list'+plural]=async({search,page=1,limit=20,status,policyType,carrierId}={})=>{const rows=filter(db[plural],search).filter(r=>(!status||norm(status)==='all'||norm(r.status)===norm(status))&&(!policyType||norm(r.policyType)===norm(policyType))&&(!carrierId||r.carrierId===carrierId));return {data:clone(rows.slice((page-1)*limit,page*limit)),total:rows.length};};
 api['get'+singular]=async id=>{const row=db[plural].find(r=>r.id===id);if(!row)throw Error('Sample record not found');return clone(row);};
 api['create'+singular]=async body=>{const row={...body,id:'demo-'+(++seq),createdAt:date()};db[plural].unshift(row);return clone(row);};
 api['update'+singular]=async(id,body)=>{const row=db[plural].find(r=>r.id===id);if(!row)throw Error('Sample record not found');Object.assign(row,body,{id,updatedAt:date()});return clone(row);};
 api['delete'+singular]=async id=>{db[plural]=db[plural].filter(r=>r.id!==id);return {};};
}
api.searchCarriers=async q=>clone(filter(db.Carriers,q));
api.searchContacts=async q=>filter([{id:'c1',name:'Maya Chen',email:'maya@example.invalid'},{id:'c2',name:'Diego Alvarez',email:'diego@example.invalid'}],q);
api.getPoliciesByType=async(period='all')=>({period,policiesByType:breakdown(db.Policies.filter(r=>inPeriod(r,period)),'policyType')});
api.getStats=async()=>{
 const active=db.Policies.filter(p=>norm(p.status)==='active'),daysLeft=p=>Math.round((Date.parse(p.coverageEnd)-Date.parse(day()))/86400000),expiring=active.filter(p=>daysLeft(p)>=0&&daysLeft(p)<=30),open=db.Claims.filter(r=>!['paid','denied','closed'].includes(norm(r.status))),paid=db.Claims.filter(r=>norm(r.status)==='paid'&&inPeriod(r,'this_month')),pending=db.Commissions.filter(r=>norm(r.status)==='pending'),renewed=db.Renewals.filter(r=>norm(r.status)==='renewed').length,closed=db.Renewals.filter(r=>['renewed','lapsed','declined'].includes(norm(r.status))).length;
 const recentActivity=Object.entries(keys).filter(([,k])=>['Policy','Claim','Quote','Renewal'].includes(k)).flatMap(([k,kind])=>db[k].map(r=>({kind,title:kind+' '+(r[ kind.toLowerCase()+'Number']||r.policyNumber||r.id)+' '+(r.updatedAt?'updated':'created'),subtitle:r.holderName||r.customerName||r.status,when:r.updatedAt||r.createdAt}))).sort((a,b)=>String(b.when).localeCompare(String(a.when))).slice(0,6);
 return {totalPolicies:db.Policies.length,kpis:{activePolicies:{count:active.length,totalPremium:sum(active,'premium')},expiring30:{count:expiring.length,premiumAtRisk:sum(expiring,'premium')},openClaims:{count:open.length,totalClaimed:sum(open,'claimedAmount')},claimsPaidThisMonth:{count:paid.length,totalPaid:sum(paid,'paidAmount')},commissionsDue:{count:pending.length,amount:sum(pending,'amount')},renewalRate:{percent:closed?Math.round(renewed/closed*100):0}},policiesByType:breakdown(db.Policies,'policyType'),recentActivity,upcomingRenewals:expiring.map(p=>({id:p.id,policyNumber:p.policyNumber,customer:p.holderName,policyType:p.policyType,date:p.coverageEnd,premium:p.premium,daysLeft:daysLeft(p)}))};
};
api.getReports=async()=>{const s=await api.getStats(),active=db.Policies.filter(r=>norm(r.status)==='active'),count=(rows,status)=>rows.filter(r=>norm(r.status)===status).length,paid=db.Claims.filter(r=>norm(r.status)==='paid'),pending=db.Commissions.filter(r=>norm(r.status)==='pending'),paidComm=db.Commissions.filter(r=>norm(r.status)==='paid'),premium=s.kpis.activePolicies.totalPremium;
 return {totalActivePremium:premium,claims:{open:s.kpis.openClaims.count,paid:paid.length,denied:count(db.Claims,'denied'),closed:count(db.Claims,'closed'),totalClaimed:sum(db.Claims,'claimedAmount'),totalPaid:sum(paid,'paidAmount'),lossRatio:premium?Math.round(sum(paid,'paidAmount')/premium*100):0},commissions:{pendingAmount:sum(pending,'amount'),pendingCount:pending.length,paidAmount:sum(paidComm,'amount'),paidCount:paidComm.length,totalAmount:sum(db.Commissions,'amount')},renewals:{pending:count(db.Renewals,'pending'),renewed:count(db.Renewals,'renewed'),lapsed:count(db.Renewals,'lapsed'),declined:count(db.Renewals,'declined'),rate:s.kpis.renewalRate.percent},premiumByType:breakdown(active,'policyType').map(r=>({...r,premium:sum(active.filter(p=>p.policyType===r.type),'premium')})),policiesByStatus:breakdown(db.Policies,'status').map(r=>({status:r.type,count:r.count})),newBusiness:breakdown(db.Policies.map(r=>({...r,month:r.createdAt.slice(0,7)})),'month').map(r=>({month:r.type,count:r.count,premium:sum(db.Policies.filter(p=>p.createdAt.startsWith(r.type)),'premium')}))};};
api.uploadDocument=async form=>{const f=form.get('file');return api.createDocument({title:String(form.get('title')||f?.name||'Sample document'),fileName:f?.name||'Sample document',notes:String(form.get('notes')||''),docType:String(form.get('docType')||'Policy'),policyId:String(form.get('policyId')||''),policyNumber:db.Policies.find(p=>p.id===form.get('policyId'))?.policyNumber,size:Number(f?.size||0)});};
api.getDocumentLink=async()=>{throw Error('Demo document metadata only; no file is stored.');};
api.convertQuote=async()=>{throw Error('Quote conversion is not available in this demo yet.');};
api.renewPolicy=async()=>{throw Error('Policy renewal is not available in this demo yet.');};
export default api;
