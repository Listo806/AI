/** Approved UTC session windows, including holidays and maintenance exclusions.
 * No inferred exchange hours. Missing or expired coverage fails closed. */
export type SessionCalendar = { approved: true; validFrom: string; validUntil: string; windows: {start:string; end:string}[] };
const utc = (s: unknown): number => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(s) ? Date.parse(s) : NaN;
export function sessionOpen(calendar: unknown, now: number): boolean {
 const c=calendar as SessionCalendar | undefined;
 if(!c || c.approved!==true || !Array.isArray(c.windows) || !Number.isFinite(now)) return false;
 const from=utc(c.validFrom), until=utc(c.validUntil);
 if(!(from<=now && now<until)) return false;
 let previous=from, open=false;
 for(const w of c.windows){
  if(!w) return false;
  const start=utc(w.start), end=utc(w.end);
  if(!(previous<=start && start<end && end<=until)) return false;
  previous=end;
  if(start<=now && now<end) open=true;
 }
 return open;
}
/** First approved window end; maintenance breaks are conservative challenge cutoffs. */
export function sessionEnd(calendar:unknown,now:number):number|null {
 if(!sessionOpen(calendar,now))return null;
 const c=calendar as SessionCalendar;
 const w=c.windows.find(w=>utc(w.start)<=now&&now<utc(w.end));
 return w?utc(w.end):null;
}
export function earlyCutoffDue(end:number,now:number):boolean {
 return Number.isFinite(end)&&Number.isFinite(now)&&now>=end-10000;
}
/** Cap the approved instrument window at 16:10 New York, including DST. */
export function challengeInstrumentEnd(calendar:unknown,now:number):number|null {
 const end=sessionEnd(calendar,now);if(end===null)return null;
 const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
 const p=Object.fromEntries(fmt.formatToParts(new Date(now)).map(x=>[x.type,x.value]));
 const minute=Number(p.hour)*60+Number(p.minute);
 const day=new Date(Date.UTC(Number(p.year),Number(p.month)-1,Number(p.day)+(minute>=1080?1:0)));
 // New York 16:10 is either 20:10 or 21:10 UTC; verify local date and time.
 for(const h of [20,21]){const t=Date.UTC(day.getUTCFullYear(),day.getUTCMonth(),day.getUTCDate(),h,10);const q=Object.fromEntries(fmt.formatToParts(new Date(t)).map(x=>[x.type,x.value]));if(q.hour==='16'&&q.minute==='10'&&t>now)return Math.min(end,t);}
 return null;
}
