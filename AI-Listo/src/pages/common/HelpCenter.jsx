import React,{useEffect,useState} from "react";
import styles from "./Help.module.css";
import {Bot,Search,BookOpen,ArrowRight} from "lucide-react";
import {websiteArticles,openWebsiteAssistant} from "../../api/websiteAssistantApi";
import "./WebsiteHelpCenter.css";

export default function HelpCenter(){
 const [search,setSearch]=useState(""),[articles,setArticles]=useState([]),[loading,setLoading]=useState(true),[error,setError]=useState(""),[expanded,setExpanded]=useState("");
 const load=async()=>{setLoading(true);setError("");try{const result=await websiteArticles();setArticles(result.articles||[]);}catch(e){setError("Unable to load the approved help articles. Please try again.");}finally{setLoading(false);}};
 useEffect(()=>{void load();},[]);
 useEffect(()=>{
  if(!articles.length)return;const id=decodeURIComponent(window.location.hash.replace(/^#article-/,""));
  if(articles.some(a=>a.id===id)){setExpanded(id);requestAnimationFrame(()=>document.getElementById("article-"+id)?.scrollIntoView({block:"center"}));}
 },[articles]);
 const list=articles.filter(a=>(a.title+" "+a.text).toLowerCase().includes(search.trim().toLowerCase()));
 const ask=(q="")=>openWebsiteAssistant({source:"help_center",question:q});
 return <main className={styles.supportPage}>
  <section className={styles.supportHero}><h1 className={styles.supportBadge}><Bot/>Cortexa Help Center</h1>
   <div className="cx-wh-search"><form className={styles.supportAskBox} onSubmit={e=>e.preventDefault()}><Search className={styles.aiChatIcon} size={20}/><input className={styles.aiInput} value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search guides, troubleshooting steps, and workflows…" aria-label="Search help articles"/>{search&&<button className="cx-wh-clear" type="button" onClick={()=>setSearch("")}>Clear</button>}</form><button type="button" className="cx-wh-primary" onClick={()=>ask(search)}><Bot size={20}/>Ask AI</button></div>
  </section>
  <section className={styles.supportIssueSection}><div className={styles.supportChipGrid}>{["WhatsApp","Leads","Pipeline","Calendar","Setup","Website"].map(topic=><button key={topic} className={styles.supportIssueChip} onClick={()=>setSearch(topic)}>{topic}</button>)}</div></section>
  <section className={styles.supportHelpSection}>
   {loading&&<p role="status">Loading articles…</p>}
   {error&&<div role="alert" className="cx-wh-notice">{error} <button type="button" onClick={load}>Retry</button></div>}
   {!loading&&!error&&list.length===0&&<div className="cx-wh-notice">No matching approved articles. <button type="button" onClick={()=>ask(search)}>Ask AI</button></div>}
   <div className="cx-wh-articles">{list.map(a=><article className="cx-wh-article" key={a.id} id={"article-"+a.id}><div className="cx-wh-title"><BookOpen size={24}/><h2>{a.title}</h2></div><p className={expanded===a.id?"":"cx-wh-excerpt"}>{a.text}</p><div className="cx-wh-actions"><button type="button" onClick={()=>setExpanded(expanded===a.id?"":a.id)}>{expanded===a.id?"Show less":"Read article"}<ArrowRight size={15}/></button>{expanded===a.id&&a.guideUrl&&<a href={a.guideUrl}>Related guide</a>}<button type="button" onClick={()=>ask(a.title)}>Ask AI</button></div></article>)}</div>
  </section>
  <section className="cx-wh-bottom"><div><h2>Still need help?</h2><p>Ask the assistant for troubleshooting steps or request help from our team.</p></div><button type="button" className="cx-wh-primary" onClick={()=>ask(search)}><Bot size={20}/>Ask AI</button><a href="/contact">Contact Us</a></section>
 </main>;
}
