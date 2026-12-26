import React,{useCallback,useEffect,useRef,useState} from "react";
import {Link,useSearchParams} from "react-router-dom";
import {Globe,RefreshCw,MessageCircle,Mail,Search,ArrowLeft} from "lucide-react";
import {newWebsiteRequestId,websiteStaffList,websiteStaffDetail,websiteStaffAction} from "../../api/websiteAssistantApi";
import {primaryRouteIsQr} from "../../config/whatsappUi";
import "./WebsiteConversations.css";

const date=v=>v?new Date(v).toLocaleString():"";
const TYPE={sales:"Sales",setup:"Setup",website:"Website services",support:"Support"};
export default function WebsiteConversations(){
 const [params,setParams]=useSearchParams();
 const [threads,setThreads]=useState([]),[detail,setDetail]=useState(null),[selected,setSelected]=useState(params.get("thread")||""),[search,setSearch]=useState(""),[filter,setFilter]=useState("all"),[reply,setReply]=useState(""),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[error,setError]=useState("");
 const [verify,setVerify]=useState(false),[contactId,setContactId]=useState(""),[verificationNote,setVerificationNote]=useState("");
 const pending=useRef(null),generation=useRef(0);
 const load=useCallback(async(id,showLoading=false)=>{
  const gen=++generation.current;
  if(showLoading)setLoading(true);
  try{
   const list=await websiteStaffList();
   const item=id?await websiteStaffDetail(id):null;
   if(gen!==generation.current)return;
   setThreads(list.threads||[]);setDetail(item);setError("");
  }catch(e){if(gen===generation.current){setError(e.message||"Unable to load website conversations.");setDetail(null);setThreads([]);}}
  finally{if(gen===generation.current)setLoading(false);}
 },[]);
 useEffect(()=>{void load(selected,true);const timer=setInterval(()=>{if(!pending.current)void load(selected);},20000);return()=>{++generation.current;clearInterval(timer);};},[selected,load]);
 function choose(id){++generation.current;setSelected(id);setParams(id?{thread:id}:{});setDetail(null);setReply("");setVerify(false);setContactId("");setVerificationNote("");pending.current=null;}
 async function act(action,extra={}){
  if(saving||!selected)return;
  const payload={action,...extra},key=JSON.stringify(payload);
  if(!pending.current||pending.current.key!==key)pending.current={key,requestId:newWebsiteRequestId()};
  setSaving(true);setError("");
  try{await websiteStaffAction(selected,{...payload,requestId:pending.current.requestId});pending.current=null;if(action==="reply")setReply("");if(action==="verify-contact")setVerify(false);await load(selected);}
  catch(e){setError(e.message||"Action failed. Retry to continue.");}
  finally{setSaving(false);}
 }
 const filtered=threads.filter(t=>(filter==="all"||t.request_type===filter)&&[t.name,t.email,t.summary,t.source,t.request_type].filter(Boolean).join(" ").toLowerCase().includes(search.toLowerCase()));
 const t=detail?.thread;
 return <div className="leads-page cx-wc-page">
  <div className="cx-wc-header"><div><h1><MessageCircle size={23}/> Conversations</h1><p>Website AI, Contact Us, Help Center and email replies.</p></div><button type="button" onClick={()=>load(selected,true)} disabled={saving}><RefreshCw size={17}/>Refresh</button></div>
  <nav className="cx-wc-tabs" aria-label="Conversation channels"><Link to={primaryRouteIsQr?"/dashboard/whatsapp-qr":"/dashboard/whatsapp"}>WhatsApp</Link><span aria-current="page"><Globe size={16}/>Website &amp; support</span></nav>
  {error&&<p className="cx-wc-error" role="alert">{error} <button type="button" onClick={()=>load(selected,true)}>Refresh</button></p>}
  <div className={"cx-wc-grid "+(selected?"has-selection":"")}>
   <aside className="cx-wc-list"><div className="cx-wc-filters"><label><Search size={16}/><input aria-label="Search conversations" placeholder="Search conversations" value={search} onChange={e=>setSearch(e.target.value)}/></label><select aria-label="Request type" value={filter} onChange={e=>setFilter(e.target.value)}><option value="all">All requests</option>{Object.entries(TYPE).map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></div>
    {loading?<p>Loading…</p>:filtered.length===0?<p>No website conversations yet.</p>:filtered.map(x=><button type="button" disabled={saving} key={x.id} className={"cx-wc-thread "+(selected===x.id?"active":"")} onClick={()=>choose(x.id)}><strong>{x.name||"Website visitor"}</strong><small>{TYPE[x.request_type]||"Product question"} · {x.source.replaceAll("_"," ")} · {x.owner_type==="human"?"Team":"AI"}</small>{x.summary&&<span>{x.summary}</span>}<time>{date(x.updated_at)}</time></button>)}
   </aside>
   <section className="cx-wc-detail">
    {!t?<div className="cx-wc-empty">{loading?"Loading conversation…":"Select a conversation to view its messages and linked CRM records."}</div>:<>
     <div className="cx-wc-detail-head"><button className="cx-wc-mobile-back" type="button" onClick={()=>choose("")}><ArrowLeft size={18}/>Back</button><div><h2>{t.name||"Website visitor"}</h2><p>{t.email||"Anonymous"} · {t.owner_type==="ai"?"AI responding":"Team handoff"}</p></div><button type="button" disabled={saving} onClick={()=>act(t.owner_type==="ai"?"takeover":"resume")}>{t.owner_type==="ai"?"Take over":"Resume AI"}</button></div>
     <div className="cx-wc-transcript">{detail.messages.map(m=><div key={m.id} className={"cx-wc-msg "+m.role}><strong>{m.role==="visitor"?"Visitor":m.role==="assistant"?"Cortexa AI":m.role==="staff"?"Team":"System"}</strong><p>{m.body}</p><time>{date(m.created_at)}</time></div>)}</div>
     <form className="cx-wc-reply" onSubmit={e=>{e.preventDefault();if(reply.trim())void act("reply",{message:reply.trim()});}}><textarea aria-label="Reply message" placeholder={t.email?"Reply in this thread and send by email…":"Reply in this website conversation…"} value={reply} onChange={e=>setReply(e.target.value)} maxLength={4000} rows={3}/><button className="cx-wc-primary" disabled={saving||!reply.trim()}><Mail size={16}/>Send reply</button></form>
    </>}
   </section>
   {t&&<aside className="cx-wc-records"><h2>Request details</h2><dl><dt>Conversation ID</dt><dd>{t.id}</dd><dt>Source</dt><dd>{t.source.replaceAll("_"," ")}</dd><dt>Request type</dt><dd>{TYPE[t.request_type]||"Product question"}</dd><dt>Summary</dt><dd>{t.summary||"No handoff requested"}</dd><dt>Next action</dt><dd>{t.next_action||"Answer product question"}</dd><dt>Lead ID</dt><dd>{t.lead_id?<Link to={"/dashboard/leads/"+t.lead_id}>{t.lead_id}</Link>:"—"}</dd><dt>Pipeline record ID</dt><dd>{t.deal_id?<Link to="/dashboard/pipeline">{t.deal_id}</Link>:"—"}</dd><dt>Appointment ID</dt><dd>{t.appointment_id?<Link to="/dashboard/calendar">{t.appointment_id}</Link>:"—"}</dd><dt>Support request ID</dt><dd>{detail.support?.id||"—"}</dd><dt>Steps already tried</dt><dd>{detail.support?.steps_tried||t.steps_tried||"—"}</dd><dt>Verified customer/contact</dt><dd>{t.verified_contact_id||"Not verified"}</dd></dl>
    {detail.support&&<div className="cx-wc-support"><strong>Support: {detail.support.status}</strong>{detail.support.status!=="resolved"&&<button type="button" disabled={saving} onClick={()=>act("resolve")}>Resolve request</button>}</div>}
    {t.email&&<button type="button" onClick={()=>setVerify(v=>!v)}>{verify?"Cancel":"Link verified customer"}</button>}
    {verify&&<form className="cx-wc-verify" onSubmit={e=>{e.preventDefault();void act("verify-contact",{contactId,verificationNote});}}><p>Only link after independently verifying the visitor's identity. A matching email alone is not verification.</p><label>CRM contact ID<input required value={contactId} onChange={e=>setContactId(e.target.value)}/></label><label>Verification method / reference<textarea required value={verificationNote} onChange={e=>setVerificationNote(e.target.value)} maxLength={500}/></label><button disabled={saving}>Link contact</button></form>}
    {detail.calendarSync&&<div className="cx-wc-email"><strong>Google Calendar sync</strong><span>{detail.calendarSync.status}</span>{detail.calendarSync.error&&<small>{detail.calendarSync.error}</small>}</div>}<h2>Email delivery</h2>{detail.mail.length===0?<p>No email queued.</p>:detail.mail.map((m,i)=><div className="cx-wc-email" key={m.event_key+i}><strong>{m.event_key.split(":")[0]}</strong><span>{m.status}</span>{m.provider_message_id&&<small>Provider ID: {m.provider_message_id}</small>}{m.error&&<small>{m.error}</small>}</div>)}
   </aside>}
  </div>
 </div>;
}
