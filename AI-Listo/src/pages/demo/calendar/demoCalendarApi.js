// Sample appointments are private to this in-memory demo workspace.
// No live API, account, storage, e-mail, or reminder transport is used.
export const DEMO_CALENDAR_USER=Object.freeze({id:"demo-alex",name:"Alex Morgan",email:"alex@example.invalid"});
const members=[DEMO_CALENDAR_USER,{id:"demo-maya",name:"Maya Chen",email:"maya@example.invalid"},{id:"demo-diego",name:"Diego Alvarez",email:"diego@example.invalid"}];
const crm=[{id:"demo-lead-maya",kind:"lead",name:"Maya Chen",email:"maya@example.invalid"},{id:"demo-contact-diego",kind:"contact",name:"Diego Alvarez",email:"diego@example.invalid"},{id:"demo-contact-sofia",kind:"contact",name:"Sofia Bennett",email:"sofia@example.invalid"}];
const clone=x=>JSON.parse(JSON.stringify(x));
let stores=new Map(),nextId=100;
export function resetDemoCalendar(){stores=new Map();nextId=100;}
export function demoAppointmentCount(workspace) {return getStore(workspace).rows.length;}
const slug=w=>String(w||"Insurance").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
const scopeOf=w=>({mode:"workspace",workspaceType:slug(w),workspaceInstanceId:"demo-calendar:"+slug(w)});
function getStore(workspace){
 const scope=scopeOf(workspace);
 if(!stores.has(scope.workspaceInstanceId)){
  const today=new Date(), week=new Date(today);week.setDate(today.getDate()-today.getDay());
  function sample(id,title,type,day,hour,attendee,status="confirmed"){
   const start=new Date(week);start.setDate(week.getDate()+day);start.setHours(hour,0,0,0);
   const end=new Date(start.getTime()+3600000);
   return {id:scope.workspaceInstanceId+":"+id,title,type,status,startAt:start.toISOString(),endAt:end.toISOString(),assignedTo:DEMO_CALENDAR_USER.id,assignedToName:DEMO_CALENDAR_USER.name,attendeeName:attendee||"",attendeeEmail:attendee?attendee.toLowerCase().replace(/\s+/g,".")+"@example.invalid":"",calendarScope:"workspace",workspaceInstanceId:scope.workspaceInstanceId,reminderMinutesBefore:60,location:"",notes:"Sample appointment"};
  }
  const rows=[sample("a","Team planning","meeting",1,9),sample("b","Discovery call · Maya","consultation",2,10,"Maya Chen"),sample("c","Proposal review · Diego","call",4,12,"Diego Alvarez"),sample("d","Client follow-up","call",today.getDay(),15,"Sofia Bennett","pending")];
  stores.set(scope.workspaceInstanceId,{rows,activity:new Map()});
 }
 return stores.get(scope.workspaceInstanceId);
}
function within(row,from,to){return new Date(row.endAt)>new Date(from)&&new Date(row.startAt)<new Date(to);}
export function createDemoCalendarApi(workspace){
 const scope=scopeOf(workspace);
 const store=()=>getStore(workspace);
 const find=id=>{const row=store().rows.find(r=>r.id===id);if(!row)throw Error("Sample appointment not found in this workspace.");return row;};
 const validate=p=>{if(p.workspaceInstanceId!==scope.workspaceInstanceId||p.calendarScope!=="workspace")throw Error("Invalid sample workspace.");if(!p.title?.trim()||!p.startAt||!p.endAt||!(Date.parse(p.endAt)>Date.parse(p.startAt)))throw Error("Check appointment title and time.");};
 const log=(id,action)=>{const s=store();s.activity.set(id,[{id:"demo-log-"+(++nextId),action,actorName:DEMO_CALENDAR_USER.name,createdAt:new Date().toISOString(),at:new Date().toISOString()},...(s.activity.get(id)||[])]);};
 return {
  fetchCalendarContext:async()=>clone(scope),
  fetchAppointments:async(from,to)=>clone(store().rows.filter(r=>within(r,from,to))),
  fetchAppointmentStats:async(from,to)=>{const rows=store().rows.filter(r=>within(r,from,to));return {total:rows.length,...Object.fromEntries(["confirmed","pending","completed","canceled"].map(k=>[k,rows.filter(r=>r.status===k).length]))};},
  fetchTeamMembers:async()=>clone(members),
  searchCrm:async q=>clone(crm.filter(r=>JSON.stringify(r).toLowerCase().includes(String(q||"").toLowerCase()))),
  fetchProperties:async()=>scope.workspaceType==="real-estate"?[{id:"demo-property-1",title:"123 Ocean Drive"}]:[],
  fetchAppointmentActivity:async id=>{find(id);return clone(store().activity.get(id)||[]);},
  createAppointment:async p=>{validate(p);const row={...p,id:"demo-appointment-"+(++nextId),assignedToName:members.find(m=>m.id===p.assignedTo)?.name,leadName:crm.find(r=>r.id===p.leadId)?.name,contactName:crm.find(r=>r.id===p.contactId)?.name};store().rows.push(row);log(row.id,"created");return clone(row);},
  updateAppointment:async(id,p)=>{validate(p);const row=find(id);const action=p.status==="canceled"?"canceled":p.startAt!==row.startAt?"rescheduled":"updated";Object.assign(row,p,{id,assignedToName:members.find(m=>m.id===p.assignedTo)?.name,leadName:crm.find(r=>r.id===p.leadId)?.name,contactName:crm.find(r=>r.id===p.contactId)?.name});log(id,action);return clone(row);},
  deleteAppointment:async id=>{find(id);const s=store();s.rows=s.rows.filter(r=>r.id!==id);s.activity.delete(id);return {ok:true};}
 };
}
