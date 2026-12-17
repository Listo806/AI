let rows,notes,teams,seq,plans;
const now=()=>new Date().toISOString();
const prices={free:0,solo:127,business:297,scale:497};
export function resetDemoEcommerce(){seq=100;notes={};teams={};plans=Object.keys(prices).map(id=>({id,label:id,limits:{},features:{}}));rows=['active','active','free','trialing','past_due','canceled','registered','active','free','registered','active','trialing'].map((status,i)=>{const plan=status==='registered'?'':status==='free'?'free':['solo','business','scale'][i%3];return {id:`sample-${i}`,name:['Maya Chen','Diego Alvarez','Sofia Bennett','Alex Morgan'][i%4]+` ${i+1}`,email:`customer${i+1}@example.com`,status,plan_id:plan,selected_plan:plan,recurring_amount:prices[plan]||0,billing_cycle:'monthly',country:['US','EC','GB'][i%3],language:'en',source_label:['Google Ads','Taboola','Direct'][i%3],source:['google_ads','taboola','direct'][i%3],registered_at:now(),last_seen_at:now(),created_at:now(),seat_count:1};});}
resetDemoEcommerce();
const copy=x=>JSON.parse(JSON.stringify(x));const get=id=>{const r=rows.find(x=>x.id===id);if(!r)throw Error('Sample customer not found');return r;};
function filtered(p={}){return rows.filter(r=>(!p.tab||p.tab==='all'||r.status===p.tab)&&(!p.q||JSON.stringify(r).toLowerCase().includes(p.q.toLowerCase()))&&[['plan','plan_id'],['billing','billing_cycle'],['source','source_label'],['country','country'],['language','language'],['paymentStatus','status']].every(([k,v])=>!p[k]||p[k]==='all'||(p[k]==='trial'?'trialing':p[k])===r[v])&&(!p.from||r.registered_at.slice(0,10)>=p.from)&&(!p.to||r.registered_at.slice(0,10)<=p.to));}
export async function getEcommerceCustomers(p={}){const a=filtered(p);return copy({data:a.slice(p.offset||0,(p.offset||0)+(p.limit||100)),total:a.length});}
export async function getEcommerceSummary(p={}){const a=filtered({...p,tab:'all'}),n=a.length,active=a.filter(r=>r.status==='active'),free=a.filter(r=>r.status==='free').length,mrr=active.reduce((s,r)=>s+r.recurring_amount,0),pct=x=>n?Math.round(x/n*100):0;const group=k=>[...new Set(a.map(r=>r[k]).filter(Boolean))].map(id=>({id,key:id,label:id,count:a.filter(r=>r[k]===id).length}));return {kpis:{totalRegistered:n,activeCustomers:active.length,activePctOfTotal:pct(active.length),freeAccounts:free,freePctOfTotal:pct(free),mrr,arr:mrr*12,conversionRate:pct(active.length),newThisWeek:n},tabs:Object.fromEntries(['all','registered','free','trialing','active','past_due','canceled'].map(k=>[k,k==='all'?n:a.filter(r=>r.status===k).length])),breakdowns:{plan:group('plan_id'),country:group('country'),source:group('source_label'),customerStatus:[{id:'free',count:free},{id:'paid',count:active.length},{id:'registered',count:a.filter(r=>r.status==='registered').length}],customerActivity:[{id:'today',count:n}],workspaceOpportunity:[{id:'none',count:n}]}};}
export async function getEcommerceCustomerDetail(id){const r=get(id);return copy({customer:r,subscription:{plan:r.plan_id,billingCycle:r.billing_cycle,recurringAmount:r.recurring_amount,status:r.status},payments:[],activity:[],notes:notes[id]||[]});}
export async function updateEcommerceCustomer(id,b){return copy(Object.assign(get(id),b));}
export async function createEcommerceCustomer(b){const r={...b,id:`sample-${++seq}`,status:'registered',registered_at:now(),created_at:now()};rows.unshift(r);return copy(r);}
export async function deleteEcommerceCustomer(id){get(id);rows=rows.filter(r=>r.id!==id);return {ok:true};}
export async function deactivateEcommerceCustomer(id){get(id).status='canceled';return {ok:true};}
export async function changeEcommerceCustomerPlan(id,b){const r=get(id);Object.assign(r,{plan_id:b.plan,selected_plan:b.plan,billing_cycle:b.billingCycle,recurring_amount:prices[b.plan]||0});return copy(r);}
export async function addEcommerceCustomerNote(id,text){get(id);(notes[id]??=[]).unshift({id:`note-${++seq}`,text,content:text,createdAt:now(),created_at:now()});}
export async function deleteEcommerceCustomerNote(id,n){notes[id]=(notes[id]||[]).filter(x=>x.id!==n);}
export async function sendEcommerceCustomerEmail(){return {demo:true};}
export async function importEcommerceCustomers(a){for(const b of a)await createEcommerceCustomer(b);return {created:a.length,imported:a.length};}
export async function exportEcommerceCustomersCsv(p){const a=filtered(p),csv=['Name,Email,Status',...a.map(r=>[r.name,r.email,r.status].map(v=>'"'+String(v||'').replaceAll('"','""')+'"').join(','))].join('\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const link=document.createElement('a');link.href=url;link.download='demo-customers.csv';link.click();URL.revokeObjectURL(url);}
export async function getEcommerceCustomerTeam(id){get(id);const members=teams[id]||[];return copy({members,seats:{limit:5,used:members.length,available:Math.max(0,5-members.length)}});}
export async function addEcommerceCustomerTeamMember(id,b){get(id);(teams[id]??=[]).push({...b,id:`member-${++seq}`});}
export async function changeEcommerceCustomerMemberRole(id,m,role){const r=(teams[id]||[]).find(x=>x.id===m);if(r)r.role=role;}
export async function setEcommerceCustomerMemberSeat(id,m,seat){const r=(teams[id]||[]).find(x=>x.id===m);if(r)r.seat=seat;}
export async function removeEcommerceCustomerTeamMember(id,m){teams[id]=(teams[id]||[]).filter(x=>x.id!==m);}
export async function transferEcommerceCustomerOwnership(id,m){return changeEcommerceCustomerMemberRole(id,m,'owner');}
export async function getEcommercePlanConfig(){return copy({plans,enforcedPlanIds:['free']});}
export async function setEcommercePlanConfig(id,b){Object.assign(plans.find(x=>x.id===id),b);}
export async function resetEcommercePlanConfig(id){Object.assign(plans.find(x=>x.id===id),{limits:{},features:{}});}
