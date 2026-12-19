// Interactive Demo only: in-memory sample data; no CRM or billing requests.
const kinds=['quotes','proposals','orders','contracts','invoices','commissions','returns','customers','activity'];
const names=['Northstar Studio','Verde Consulting','Atlas Retail'];
const date=()=>new Date().toISOString();
const seedDate=i=>{const now=new Date();return new Date(now.getFullYear(),now.getMonth()-(i===2?1:0),i===2?15:Math.max(1,now.getDate()-i),12).toISOString();};
const clone=x=>JSON.parse(JSON.stringify(x));
const norm=x=>String(x||'').trim().toLowerCase().replace(/[ _-]+/g,'_');
const inPeriod=(r,p)=>{if(!p||p==='all')return true;const n=new Date(),d=new Date(r.createdAt);if(p==='last_30_days')return d>=new Date(n.getTime()-30*86400000)&&d<=n;const start=new Date(n.getFullYear(),n.getMonth()-(p==='last_month'?1:0),1);return d>=start&&d<new Date(start.getFullYear(),start.getMonth()+1,1);};
const statuses={quotes:'Sent',proposals:'Sent',orders:'Confirmed',contracts:'Active',invoices:'Open',commissions:'Pending',returns:'Requested',customers:'Active'};
let db,seq;
export function resetDemoSales(){
 seq=100; db=Object.fromEntries(kinds.map(k=>[k,[]]));
 for(const k of kinds.slice(0,8)) for(const [i,name] of names.entries()){
  const singular=k.slice(0,-1),createdAt=seedDate(i),number=singular.slice(0,3).toUpperCase()+'-00'+(i+1);
  db[k].push({id:k+'-'+i,name,customerName:name,contactName:['Maya Chen','Diego Alvarez','Sofia Bennett'][i],email:'contact'+i+'@example.invalid',ownerName:i===1?'Sam Rivera':'Alex Morgan',salesRepName:i===1?'Sam Rivera':'Alex Morgan',dealName:'Growth package',status:statuses[k],value:1200+i*750,amount:1200+i*750,rate:10,createdAt,updatedAt:createdAt,validUntil:date(),dueDate:date(),[singular+'Number']:number,quotesCount:1,ordersCount:1,invoicesCount:1,orderRevenue:1200+i*750});
  if(k!=='customers')db.activity.push({id:'activity-'+k+i,type:singular,title:singular[0].toUpperCase()+singular.slice(1)+' '+number+' created',subtitle:name,at:createdAt,createdAt});
 }
 db.activity.sort((a,b)=>b.at.localeCompare(a.at));
}
resetDemoSales();
const find=(k,id)=>{const r=db[k].find(x=>x.id===id);if(!r)throw Error('Demo record not found');return r;};
const list=(k,p={})=>{let a=db[k].filter(r=>JSON.stringify(r).toLowerCase().includes(String(p.search||'').toLowerCase())&&(!p.status||norm(p.status)==='all'||norm(r.status)===norm(p.status))&&(!p.type||p.type==='all'||k!=='activity'||r.type===p.type));const page=Number(p.page)||1,limit=Number(p.limit)||20;return clone({data:a.slice((page-1)*limit,page*limit),total:a.length});};
const create=(k,b)=>{const r={...b,id:'demo-'+(++seq),createdAt:date(),updatedAt:date()};db[k].unshift(r);return clone(r);};
const total=rows=>rows.reduce((a,r)=>a+Number(r.value??r.amount??0),0);
const stat=rows=>({count:rows.length,value:total(rows)});
const active=(k,closed)=>db[k].filter(r=>!closed.includes(norm(r.status)));
const api={
 async getStats({pipelinePeriod='all',repsPeriod='all',activityType='all'}={}){
  const quote=active('quotes',['accepted','rejected','expired','cancelled','canceled']),proposal=active('proposals',['accepted','rejected','expired','cancelled','canceled']);
  const orders=db.orders.filter(r=>!['cancelled','canceled'].includes(norm(r.status)));
  const reps={};for(const r of orders.filter(x=>inPeriod(x,repsPeriod))){const name=r.ownerName||r.salesRepName||'Unassigned';reps[name]??={name,amount:0,orders:0};reps[name].amount+=Number(r.value??r.amount??0);reps[name].orders++;}
  const pipeline=[['Quotes',quote,'blue'],['Proposals',proposal,'green']].map(([label,rows,tone])=>{const a=rows.filter(r=>inPeriod(r,pipelinePeriod));return {label,value:total(a),dealCount:a.length,tone};}).filter(r=>r.dealCount);
  const closed=db.quotes.concat(db.proposals).filter(r=>['accepted','rejected','expired'].includes(norm(r.status)));
  return {openQuotes:stat(quote),openProposals:stat(proposal),ordersThisMonth:stat(orders.filter(r=>inPeriod(r,'this_month'))),outstandingInvoices:stat(active('invoices',['paid','void','cancelled','canceled'])),commissionsDue:{...stat(active('commissions',['paid','cancelled','canceled'])),amount:total(active('commissions',['paid','cancelled','canceled']))},conversionRate:{percent:closed.length?Math.round(100*closed.filter(r=>norm(r.status)==='accepted').length/closed.length):0},pipeline,recentActivity:list('activity',{type:activityType,limit:4}).data,topReps:Object.values(reps).sort((a,b)=>b.amount-a.amount),expectedRevenue:stat(orders),overviewFilters:{pipelinePeriod,repsPeriod,activityType}};
 },
 async searchContacts(search){return list('customers',{search}).data;},
 async listCustomers(p){return list('customers',p);},
 async listActivity(p){return list('activity',p);},
 async logActivity(b){return create('activity',{...b,type:'activity',subtitle:b.details,at:date()});},
 async convertQuoteToProposal(id){return api.createProposal({...find('quotes',id),status:'Draft'});},
 async convertProposalToOrder(id){return api.createOrder({...find('proposals',id),status:'Draft'});}
};
for(const k of kinds.slice(0,7)){
 const plural=k[0].toUpperCase()+k.slice(1),singular=plural.slice(0,-1),kind=singular.toLowerCase();
 api['list'+plural]=async p=>list(k,p);api['get'+singular]=async id=>clone(find(k,id));
 api['create'+singular]=async b=>{const r=create(k,{...b,[kind+'Number']:b[kind+'Number']||kind.slice(0,3).toUpperCase()+'-'+(seq+1)});create('activity',{type:kind,title:singular+' '+r[kind+'Number']+' created',subtitle:r.customerName,at:date()});return r;};
 api['update'+singular]=async(id,b)=>clone(Object.assign(find(k,id),b,{id,updatedAt:date()}));api['delete'+singular]=async id=>{find(k,id);db[k]=db[k].filter(r=>r.id!==id);return {ok:true};};
}
export default api;
