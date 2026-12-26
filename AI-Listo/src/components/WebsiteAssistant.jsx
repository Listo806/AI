import React, {useEffect, useRef, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowLeft, ChevronRight, Send, X, LoaderCircle} from "lucide-react";
import {getWebsiteVisitorToken, newWebsiteRequestId, rotateWebsiteVisitorToken, websiteTurn} from "../api/websiteAssistantApi";
import "./WebsiteAssistant.css";

const SHORTCUTS = [
 ["automate","Explore what you can automate"],
 ["whatsapp","Connect your WhatsApp"],
 ["connect","Connect your website and CRM"],
 ["answers","See how AI answers customer questions"],
 ["leads","Turn inquiries into leads in your pipeline"],
 ["followup","See how AI follows up with leads"],
 ["appointments","See how AI books appointments automatically"],
 ["setup","Get help setting everything up"],
 ["modernize","Modernize your website for AI"],
];
const TYPES = [["sales","Sales inquiry"],["setup","Setup assistance"],["website","Website services"],["support","Support request"]];
function Star({size=26}) {
 return <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" fill="currentColor"><path d="M16 0c3.2 10.2 5.8 12.8 16 16-10.2 3.2-12.8 5.8-16 16C12.8 21.8 10.2 19.2 0 16 10.2 12.8 12.8 10.2 16 0Z"/></svg>;
}
const initialDetails = {name:"",email:"",description:"",websiteUrl:"",stepsTried:""};
function slotLabel(slot){try{return new Intl.DateTimeFormat(undefined,{weekday:"short",month:"short",day:"numeric",hour:"numeric",minute:"2-digit",timeZone:slot.timezone,timeZoneName:"short"}).format(new Date(slot.start));}catch{return slot.start;}}
export default function WebsiteAssistant(){
 const [open,setOpen]=useState(false),[messages,setMessages]=useState([]),[showTopics,setShowTopics]=useState(true);
 const [query,setQuery]=useState(""),[busy,setBusy]=useState(false),[failure,setFailure]=useState(null);
 const [source,setSource]=useState("website"),[type,setType]=useState(""),[details,setDetails]=useState(initialDetails);
 const [hasDetails,setHasDetails]=useState(false),[owner,setOwner]=useState("ai"),[slots,setSlots]=useState([]),[selected,setSelected]=useState(""),[booked,setBooked]=useState(false),[bookingIntent,setBookingIntent]=useState(false);
 const [suggest,setSuggest]=useState(null);
 const token=useRef(null), pending=useRef(false), lastQuestion=useRef(""), panel=useRef(null), content=useRef(null), launcher=useRef(null), restored=useRef(false);
 const visitor=()=>token.current||(token.current=getWebsiteVisitorToken());
 const close=()=>{setOpen(false);launcher.current?.focus();};
 const openPanel=(data={})=>{
  setOpen(true);setSource(data.source||"website");
  if(data.question)setQuery(data.question);
  if(data.requestType){setType(data.requestType);setShowTopics(false);}
 };
 useEffect(()=>{
  const handler=(event)=>openPanel(event.detail);
  window.addEventListener("cortexa:open-website-assistant",handler);
  return()=>window.removeEventListener("cortexa:open-website-assistant",handler);
 },[]);
 useEffect(()=>{
  if(!open)return;
  const key=(e)=>{if(e.key==="Escape")close();}; document.addEventListener("keydown",key);
  const timer=setTimeout(()=>panel.current?.focus(),0);
  return()=>{document.removeEventListener("keydown",key);clearTimeout(timer);};
 },[open]);
 useEffect(()=>{if(content.current&&!showTopics)content.current.scrollTop=content.current.scrollHeight;},[messages,busy,slots,type,showTopics,failure]);
 // Reopen the same tab's history on navigating between public pages, and poll
 // for staff replies only after the visitor has actually started a conversation.
 useEffect(()=>{
  if(!open)return;
  let alive=true;
  const sync=async(initial=false)=>{
   if(pending.current)return;
   if(initial){
    let existing=null;try{existing=sessionStorage.getItem("cortexa.website.visitor.v1.chat");}catch{}
    if(restored.current||!existing)return;
    restored.current=true;
   }else if(!token.current)return;
   try{
    const result=await websiteTurn({visitorToken:visitor(),requestId:newWebsiteRequestId(),action:"sync",source});
    if(!alive||pending.current)return;
    setOwner(result.owner||"ai");setHasDetails(!!result.hasDetails);setBooked(!!result.booked);
    if(result.history?.length){
     setMessages(old=>result.history.map((m,i)=>({role:m.role==="visitor"?"user":m.role==="staff"?"staff":"assistant",text:m.body,
      links:m.links||old.filter(x=>x.text===m.body).at(-1)?.links||[],id:m.created_at+":"+i})));
     if(initial){setShowTopics(false);lastQuestion.current=result.history.filter(m=>m.role==="visitor").at(-1)?.body||"";}
    }
   }catch{/* A user action reports connection errors and can be retried. */}
  };
  void sync(true);const timer=setInterval(()=>void sync(false),15000);
  return()=>{alive=false;clearInterval(timer);};
 },[open,source]);
 const append=(role,text,links=[])=>setMessages(prev=>[...prev,{role,text,links,id:newWebsiteRequestId()}]);
 async function execute(payload,display="",retry=false){
  if(pending.current)return;
  pending.current=true;restored.current=true;setBusy(true);setFailure(null);setShowTopics(false);
  if(display&&!retry)append("user",display);
  try{
   const result=await websiteTurn(payload);
   if(result.text)append("assistant",result.text,result.links||[]);
   if(result.owner)setOwner(result.owner);
   if(result.hasDetails)setHasDetails(true);
   if(result.booked){setBooked(true);setSlots([]);setSelected("");}
   if(result.slots){setSlots(result.slots);setSelected("");}
   if(result.suggest)setSuggest(result.suggest);
   if(payload.action==="followup"){
    setType("");setSuggest(null);
    if(bookingIntent&&result.canBook){setBookingIntent(false);pending.current=false;setBusy(false);await sendAction("slots");return;}
   }
  }catch(error){setFailure({payload,display,message:error.message||"Unable to send. Check your connection and retry."});}
  finally{pending.current=false;setBusy(false);}
 }
 function sendAction(action,extra={},display=""){
  return execute({visitorToken:visitor(),requestId:newWebsiteRequestId(),source,action,...extra},display);
 }
 function ask(question,shortcut=""){
  if(!question.trim()||busy||failure)return;
  lastQuestion.current=question.trim();setQuery("");setType("");setSuggest(null);setSlots([]);
  void sendAction("question",{message:question.trim(),shortcut},question.trim());
 }
 function followup(r){
  setType(r);setShowTopics(false);setDetails(prev=>({...prev,description:prev.description||lastQuestion.current}));
 }
 function submit(e){
  e.preventDefault();
  if(busy||failure)return;
  void sendAction("followup",{...details,type},details.description);
 }
 function startBooking(){
  if(hasDetails){void sendAction("slots");return;}
  setBookingIntent(true);followup(type&&type!=="support"?type:"sales");
 }
 function reset(){
  token.current=rotateWebsiteVisitorToken();restored.current=true;setMessages([]);setShowTopics(true);setDetails(initialDetails);setQuery("");setType("");setBooked(false);setHasDetails(false);setOwner("ai");setSlots([]);setSuggest(null);setFailure(null);setBookingIntent(false);
 }
 if(typeof document==="undefined")return null;
 return createPortal(<div className="cx-website-assist">
  {open&&<section className="cx-wa-panel" role="dialog" aria-label="Cortexa AI" tabIndex={-1} ref={panel}>
   <header className="cx-wa-header"><div><Star/><strong>Cortexa AI</strong></div><button type="button" aria-label="Close Cortexa AI" onClick={close}><X size={26}/></button></header>
   <div className="cx-wa-scroll" ref={content}>
    {showTopics?<><h2>What would you like to know?</h2><div className="cx-wa-shortcuts">{SHORTCUTS.map(([id,label])=><button key={id} type="button" onClick={()=>ask(label,id)} disabled={busy||!!failure}><span>{label}</span><ChevronRight size={19}/></button>)}</div></>:
    <>
     <div className="cx-wa-chat-nav"><button type="button" disabled={busy||!!failure} onClick={()=>setShowTopics(true)}><ArrowLeft size={16}/> Topics</button><button type="button" onClick={reset} disabled={busy}>New conversation</button></div>
     <div className="cx-wa-messages" aria-live="polite">{messages.map(m=><div key={m.id} className={"cx-wa-message "+m.role}>{m.role==="staff"&&<strong>Team reply</strong>}<div>{m.text}</div>{m.links?.filter(l=>typeof l.url==="string"&&l.url.startsWith("/")&&!l.url.startsWith("//")).map(l=><a key={l.url} href={l.url}>{l.label} <ChevronRight size={14}/></a>)}</div>)}</div>
     {busy&&<p className="cx-wa-loading" role="status"><LoaderCircle size={17}/> Working on your request…</p>}
     {failure&&<div className="cx-wa-error" role="alert"><p>{failure.message}</p><button type="button" onClick={()=>execute(failure.payload,failure.display,true)}>Retry</button><button type="button" onClick={()=>setFailure(null)}>Dismiss</button></div>}
     {!busy&&!failure&&owner==="ai"&&!type&&messages.length>0&&<div className="cx-wa-actions">
      {suggest&&<button type="button" onClick={()=>followup(suggest)}>{suggest==="support"?"Ask the team for help":suggest==="setup"?"Request setup assistance":suggest==="website"?"Request website review":"Request follow-up"}</button>}
      {!suggest&&<button type="button" onClick={()=>followup("sales")}>Request follow-up</button>}
      {!booked&&<button type="button" onClick={startBooking}>Book an appointment</button>}
      {suggest!=="support"&&<button type="button" onClick={()=>followup("support")}>I still need help</button>}
     </div>}
     {type&&<form className="cx-wa-details" onSubmit={submit}>
      <div className="cx-wa-detail-title"><strong>Request follow-up</strong><button type="button" aria-label="Cancel follow-up" onClick={()=>{setType("");setBookingIntent(false);}}><X size={17}/></button></div>
      <label>Request type<select value={type} onChange={e=>setType(e.target.value)}>{TYPES.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>
      <label>Name<input value={details.name} onChange={e=>setDetails(d=>({...d,name:e.target.value}))} required={!hasDetails} maxLength={120} autoComplete="name"/></label>
      <label>Reply email<input type="email" value={details.email} onChange={e=>setDetails(d=>({...d,email:e.target.value}))} required={!hasDetails} maxLength={254} autoComplete="email"/></label>
      {type==="website"&&<label>Website URL<input type="url" placeholder="https://example.com" value={details.websiteUrl} onChange={e=>setDetails(d=>({...d,websiteUrl:e.target.value}))} required maxLength={500}/></label>}
      <label>{type==="website"?"What would you like to improve?":"Brief description"}<textarea value={details.description} onChange={e=>setDetails(d=>({...d,description:e.target.value}))} required rows={3} maxLength={5000}/></label>
      {type==="support"&&<label>Steps already tried (optional)<textarea value={details.stepsTried} onChange={e=>setDetails(d=>({...d,stepsTried:e.target.value}))} rows={2} maxLength={3000}/></label>}
      <p>We use these details to reply to your request. Never include passwords or payment information.</p>
      <button type="submit" disabled={busy||!!failure} className="cx-wa-primary">Send request</button>
     </form>}
     {!!slots.length&&!booked&&<div className="cx-wa-slots"><strong>Available times</strong>{slots.map(s=><label key={s.start}><input type="radio" name="cx-wa-slot" checked={selected===s.start} onChange={()=>setSelected(s.start)}/><span>{slotLabel(s)}{s.status==="pending"?" · requires approval":""}</span></label>)}<button className="cx-wa-primary" type="button" disabled={!selected||busy||!!failure} onClick={()=>sendAction("book",{slot:selected},"Confirm "+slotLabel(slots.find(s=>s.start===selected)))}>Confirm appointment</button></div>}
     {owner==="human"&&<p className="cx-wa-team-status">A team member is handling this conversation. You can still send messages here.</p>}
    </>}
   </div>
   <form className="cx-wa-input" onSubmit={e=>{e.preventDefault();ask(query);}}><input aria-label="Ask a question" placeholder="Ask a question..." value={query} onChange={e=>setQuery(e.target.value)} maxLength={4000}/><button type="submit" aria-label="Send question" disabled={busy||!!failure||!query.trim()}><Send size={25} fill="currentColor"/></button></form>
  </section>}
  <button className="cx-wa-launcher" ref={launcher} type="button" aria-label={open?"Close Cortexa AI":"Open Cortexa AI"} aria-expanded={open} onClick={()=>open?close():openPanel({source:/\/help\/?$/.test(window.location.pathname)?"help_center":"website"})}><Star size={31}/></button>
 </div>,document.body);
}
