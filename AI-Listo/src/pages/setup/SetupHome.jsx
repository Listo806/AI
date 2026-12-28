import { useRef } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Users, MessageCircle, CalendarDays, FileText, ShoppingCart, Mail, Headphones, Network, Sparkles, Share2, GitBranch, Play, Clock3, CheckCircle2, ChevronDown, X, ShieldCheck } from "lucide-react";
import { useSetup } from "./useSetup";
import { setupCopy, setupLanguage } from "./setupTranslations";
import "./setup.css";
import "./SetupReference.css";

const icons=[Users,MessageCircle,CalendarDays,FileText,ShoppingCart,Mail,Headphones,Network];
export default function SetupHome(){
  const n=useNavigate(); const {i18n}=useTranslation(); const tr=setupCopy[setupLanguage(i18n)];
  const {data,state,save}=useSetup();
  const goalsRef=useRef(null);
  if(!data) return <main className="setup-shell"><div className="setup-loading">{tr.loading}</div></main>;
  const c=data.config||{};
  const setupPath=(path,extra={})=>{const qs=new URLSearchParams(extra);const ws=data?.workspace_id&&data.workspace_id!=="default"?data.workspace_id:"";if(ws)qs.set("workspace_id",ws);const q=qs.toString();return `${path}${q?`?${q}`:""}`};
  const done=[!!c.trainingComplete,!!(c.customerChannels||[]).length,!!(c.routing?.pipelineId&&c.routing?.stageId),!!data.readiness?.ready];
  const count=done.filter(Boolean).length,pct=Math.round(count/4*100);
  const go=[()=>n(setupPath("/dashboard/ai-cortexa-setup/training")),()=>n(setupPath("/dashboard/ai-cortexa-setup/customer-entry-points")),()=>n(setupPath("/dashboard/ai-cortexa-setup/customer-entry-points",{section:"conversion"})),()=>n(setupPath("/dashboard/ai-cortexa-setup/test-launch"))];
  const stageIcons=[Sparkles,Share2,GitBranch,Play];
  return <main className="setup-shell setup-home-ref">
    <header className="setup-ref-head"><div><h1>Setup</h1></div><button className="setup-change-goal" type="button" onClick={()=>{const grid=goalsRef.current; (grid?.querySelector(".objective-ref-item.active") || grid?.querySelector(".objective-ref-item"))?.focus();}}>↻ {tr.changeGoal}</button></header>
    <section className="setup-ref-card objective-ref"><div className="objective-head"><div><h2>{tr.goalTitle}</h2></div></div>
      <div className="objective-ref-grid" ref={goalsRef}>{tr.objectives.map((x,i)=>{const I=icons[i],active=data.selected_objective===x;return <button key={x} className={`objective-ref-item ${active?"active":""}`} onClick={()=>save({selectedObjective:x},true)}><span><I/></span><b>{x}</b>{i===4&&<em>{setupLanguage(i18n)==="es"?"Recomendado":setupLanguage(i18n)==="pt"?"Recomendado":"Recommended"}</em>}{active&&<CheckCircle2 className="obj-check"/>}</button>})}</div>
    </section>
    <section className="setup-reference-steps"><div className="setup-ref-progress"><b>{tr.setupProgress}</b><span>{count} of 4 {tr.stepsComplete}</span><div><i style={{width:`${pct}%`}}/></div><span>{pct}% complete</span></div>
    <div className="stage-ref-list">{tr.stages.map((s,i)=>{const I=stageIcons[i];const status=i===0?(done[i]?tr.complete:tr.inProgress):i===3?(done[i]?tr.complete:tr.readyTest):(done[i]?tr.complete:tr.notConfigured);return <article key={s[0]} className="stage-ref-row"><span className="stage-ref-num">{i+1}</span><span className={`stage-ref-icon s${i}`}><I/></span><div className="stage-ref-copy"><h3>{s[0]}</h3><p>{s[1]}</p></div><span className={`stage-ref-status ${done[i]?"done":i===0?"progress":i===3?"test":""}`}>{i===0&&!done[i]?<Clock3/>:<CheckCircle2/>}{status}</span><button className={`stage-ref-btn ${i===0?"primary":""}`} onClick={go[i]}>{done[i]&&i!==3?"Review":s[2]}</button><ChevronDown/></article>})}</div></section>
    {!c.assistanceDismissed&&<section className="assist-ref"><span className="assist-ref-icon"><Headphones/></span><div><h3>{tr.assistance}</h3><p>{tr.assistanceSub}</p><div><span>✦ AI Agent Setup Assistance</span><span>◉ Website & Connection Assistance</span></div><small>Optional paid services quoted separately based on your requirements.</small></div><button className="stage-ref-btn" onClick={()=>n(setupPath("/dashboard/ai-cortexa-setup/assistance"))}>{tr.request}</button><button className="assist-x" onClick={()=>save({assistanceDismissed:true},true)}><X/></button></section>}
    <footer className="setup-ref-footer"><span><ShieldCheck/>{tr.autoSave}</span><span>{tr.needHelp} <button onClick={()=>n(setupPath("/dashboard/ai-cortexa-setup/assistance"))}>{tr.support} ↗</button></span></footer>
  </main>
}