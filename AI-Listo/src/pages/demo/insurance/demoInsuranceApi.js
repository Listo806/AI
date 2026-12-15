// In-memory only. No production API, storage, or external uploads.
const seed=()=>({Policies:[{id:'p1',policyNumber:'POL-1042',holderName:'Maya Chen',policyType:'Business',carrierName:'Sample Mutual',premium:1200,status:'Active'},{id:'p2',policyNumber:'POL-1043',holderName:'Diego Alvarez',policyType:'Property',carrierName:'Sample Mutual',premium:850,status:'Active'}],Claims:[{id:'cl1',claimNumber:'CLM-201',policyId:'p1',policyNumber:'POL-1042',claimType:'Property',claimedAmount:450,status:'Open'}],Quotes:[],Renewals:[],Carriers:[{id:'ca1',name:'Sample Mutual',status:'Active'}],Commissions:[],Documents:[]});
let db=seed(),seq=100;
export function resetInsuranceDemo(){db=seed();seq=100;}
const clone=x=>JSON.parse(JSON.stringify(x));
const filter=(rows,q)=>rows.filter(r=>JSON.stringify(r).toLowerCase().includes(String(q||'').toLowerCase()));
const api={};
for(const [plural,singular] of Object.entries({Policies:'Policy',Claims:'Claim',Quotes:'Quote',Renewals:'Renewal',Carriers:'Carrier',Commissions:'Commission',Documents:'Document'})){
 api['list'+plural]=async({search,page=1,limit=20}={})=>{const rows=filter(db[plural],search);return {data:clone(rows.slice((page-1)*limit,page*limit)),total:rows.length};};
 api['get'+singular]=async id=>{const row=db[plural].find(r=>r.id===id);if(!row)throw Error('Sample record not found');return clone(row);};
 api['create'+singular]=async body=>{const row={...body,id:'demo-'+(++seq)};db[plural].push(row);return clone(row);};
 api['update'+singular]=async(id,body)=>{const row=db[plural].find(r=>r.id===id);if(!row)throw Error('Sample record not found');Object.assign(row,body);return clone(row);};
 api['delete'+singular]=async id=>{db[plural]=db[plural].filter(r=>r.id!==id);return {};};
}
api.searchCarriers=async q=>clone(filter(db.Carriers,q));
api.searchContacts=async q=>filter([{id:'c1',name:'Maya Chen',email:'maya@example.invalid'},{id:'c2',name:'Diego Alvarez',email:'diego@example.invalid'}],q);
api.getStats=async()=>{const active=db.Policies.filter(p=>String(p.status).toLowerCase()==='active'),sum=active.reduce((n,p)=>n+Number(p.premium||0),0);const types={};db.Policies.forEach(p=>{const k=p.policyType||'Other';types[k]=(types[k]||0)+1;});return {totalPolicies:db.Policies.length,kpis:{activePolicies:{count:active.length,totalPremium:sum},expiring30:{count:0,premiumAtRisk:0},openClaims:{count:db.Claims.length,totalClaimed:db.Claims.reduce((n,c)=>n+Number(c.claimedAmount||0),0)},claimsPaidThisMonth:{count:0,totalPaid:0},commissionsDue:{count:db.Commissions.length,amount:0},renewalRate:{percent:0}},policiesByType:Object.entries(types).map(([type,count])=>({type,count,percent:Math.round(count/db.Policies.length*100)})),recentActivity:[],upcomingRenewals:[]};};
api.getReports=async()=>{const s=await api.getStats();return {totalActivePremium:s.kpis.activePolicies.totalPremium,claims:{open:db.Claims.length,totalClaimed:s.kpis.openClaims.totalClaimed},commissions:{},renewals:{},premiumByType:[],policiesByStatus:[],newBusiness:[]};};
api.uploadDocument=async form=>{const f=form.get('file');return api.createDocument({title:String(form.get('title')||f?.name||'Sample document'),fileName:f?.name||'Sample document',createdAt:new Date().toISOString()});};
api.getDocumentLink=async()=>{throw Error('Demo document metadata only; no file is stored.');};
api.convertQuote=async()=>{throw Error('Quote conversion is not available in this demo yet.');};
api.renewPolicy=async()=>{throw Error('Policy renewal is not available in this demo yet.');};
export default api;
