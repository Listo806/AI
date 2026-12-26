export interface Slot {start:string; end:string; timezone:string; status:'pending'|'confirmed'}
export function availableSlots(r:any, busy:any[], now=new Date(), max=5):Slot[] {
 if(!r?.booking_enabled) return [];
 const timezone=String(r.timezone||'UTC');
 const parts=(d:Date)=>Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',weekday:'long',hourCycle:'h23'}).formatToParts(d).map(x=>[x.type,x.value]));
 const mins=(s:any)=>{const [h,m]=String(s).split(':').map(Number);return h*60+m;};
 const open=mins(r.start_time),close=mins(r.end_time),duration=Number(r.booking_duration);
 const days=(Array.isArray(r.working_days)?r.working_days:[]).map((d:any)=>String(d).toLowerCase());
 const bufferBefore=Number(r.buffer_before||0)*60000,bufferAfter=Number(r.buffer_after||0)*60000;
 if(!Number.isFinite(duration)||duration<5||duration>480||!(close>open))return [];
 const out:Slot[]=[];
 // Iterate UTC instants, derive wall-clock in configured IANA zone (DST-aware).
 const step=5*60000, first=Math.ceil((now.getTime()+5*60000)/step)*step;
 for(let t=first;t<first+14*86400000&&out.length<max;t+=step){
  const start=new Date(t), end=new Date(t+duration*60000), p=parts(start), e=parts(end);
  const weekday=p.weekday.toLowerCase(), local=Number(p.hour)*60+Number(p.minute), endMin=Number(e.hour)*60+Number(e.minute);
  const day=p.year+'-'+p.month+'-'+p.day;
  if(!days.includes(weekday)||(!r.allow_weekends&&['saturday','sunday'].includes(weekday))||local<open||endMin>close||endMin<=local||p.day!==e.day||(local-open)%duration!==0)continue;
  if(busy.some(b=>new Date(b.start_at).getTime()<end.getTime()+bufferAfter&&new Date(b.end_at).getTime()>t-bufferBefore))continue;
  const count=busy.filter(b=>{if(b.external)return false;const x=parts(new Date(b.start_at));return x.year+'-'+x.month+'-'+x.day===day;}).length;
  if(count>=Number(r.max_daily_bookings||20))continue;
  out.push({start:start.toISOString(),end:end.toISOString(),timezone,status:r.auto_confirm&&!r.require_human_approval?'confirmed':'pending'});
 }
 return out;
}
