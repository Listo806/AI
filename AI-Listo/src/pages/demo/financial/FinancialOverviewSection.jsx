import React, {useEffect, useId, useMemo, useRef, useState} from "react";
import {Activity, ArrowRight, ChevronDown, X} from "lucide-react";
import {useTranslation} from "react-i18next";
import {money, relativeTime, initials} from "../sales/salesFormat";
import {PERIODS, REVIEW_PERIODS, applicationBreakdown, portfolioBreakdown, activities, upcomingReviews, loadOverviewRows} from "./financialOverviewData";

const COLORS = ["#0655ff", "#7528e8", "#f59e0b", "#16a34a", "#ef4444", "#0891b2"];
const AVATARS = ["lavender", "rose", "mint", "sky"];
const DESKTOP_QUERY = "(min-width: 1025px)";
const COPY = {
 en:{this_month:"This Month",last_month:"Last Month",last_30_days:"Last 30 Days",all:"All Time",reviewDays:n=>"Next "+n+" Days",allActivity:"All Activity",today:"Today",week:"Last 7 Days",month:"Last 30 Days",status:"Status",review:"Review",viewActivity:"View all activity",viewReviews:"View all reviews",noApps:"No applications in this period",noPortfolio:"No recorded holdings in this period",noActivity:"No recent activity",noReviews:n=>"No reviews in the next "+n+" days",loading:"Loading…",failed:"Could not load this summary.",retry:"Retry",close:"Close",previous:"Previous",next:"Next",tooMany:"Too many records for this summary. Use Reports for larger datasets.",applicationHint:"Submitted date, or creation date if not submitted",portfolioHint:"Active recorded holdings by valuation date, or creation date if no valuation date"},
 es:{this_month:"Este mes",last_month:"Mes pasado",last_30_days:"Últimos 30 días",all:"Todo el período",reviewDays:n=>"Próximos "+n+" días",allActivity:"Toda la actividad",today:"Hoy",week:"Últimos 7 días",month:"Últimos 30 días",status:"Estado",review:"Revisión",viewActivity:"Ver toda la actividad",viewReviews:"Ver todas las revisiones",noApps:"No hay solicitudes en este período",noPortfolio:"No hay posiciones registradas en este período",noActivity:"No hay actividad reciente",noReviews:n=>"No hay revisiones en los próximos "+n+" días",loading:"Cargando…",failed:"No se pudo cargar este resumen.",retry:"Reintentar",close:"Cerrar",previous:"Anterior",next:"Siguiente",tooMany:"Demasiados registros para este resumen. Usa Informes.",applicationHint:"Fecha de envío o creación",portfolioHint:"Posiciones activas por fecha de valoración o creación"},
 pt:{this_month:"Este mês",last_month:"Mês passado",last_30_days:"Últimos 30 dias",all:"Todo o período",reviewDays:n=>"Próximos "+n+" dias",allActivity:"Todas as atividades",today:"Hoje",week:"Últimos 7 dias",month:"Últimos 30 dias",status:"Status",review:"Revisão",viewActivity:"Ver todas as atividades",viewReviews:"Ver todas as revisões",noApps:"Nenhuma solicitação neste período",noPortfolio:"Nenhuma posição registrada neste período",noActivity:"Nenhuma atividade recente",noReviews:n=>"Nenhuma revisão nos próximos "+n+" dias",loading:"Carregando…",failed:"Não foi possível carregar este resumo.",retry:"Tentar novamente",close:"Fechar",previous:"Anterior",next:"Próximo",tooMany:"Muitos registros para este resumo. Use Relatórios.",applicationHint:"Data de envio ou criação",portfolioHint:"Posições ativas por data de avaliação ou criação"}
};

function useDesktop() {
  const [desktop,setDesktop]=useState(()=>typeof window!=="undefined" && window.matchMedia(DESKTOP_QUERY).matches);
  useEffect(()=>{
    const m=window.matchMedia(DESKTOP_QUERY), update=()=>setDesktop(m.matches);
    m.addEventListener("change",update);update();
    return ()=>m.removeEventListener("change",update);
  },[]);
  return desktop;
}
function useRows(api, kind, enabled, refreshKey, guardScope) {
  const [attempt,setAttempt]=useState(0);
  const [state,setState]=useState({loading:true,rows:[],error:null});
  useEffect(()=>{
    if(!enabled)return;
    let cancelled=false;
    const cancel=()=>{cancelled=true;};
    if(guardScope)window.addEventListener("cortexa:workspace-ai-changed",cancel);
    setState({loading:true,rows:[],error:null});
    loadOverviewRows(api,kind,()=>cancelled)
      .then(rows=>{if(!cancelled)setState({loading:false,rows,error:null});})
      .catch(error=>{if(!cancelled)setState({loading:false,rows:[],error});});
    return ()=>{cancelled=true;if(guardScope)window.removeEventListener("cortexa:workspace-ai-changed",cancel);};
  },[api,kind,enabled,refreshKey,attempt,guardScope]);
  return {...state,retry:()=>setAttempt(n=>n+1)};
}
function Dropdown({label, value, options, onChange, hint}) {
  return <label className="fsw-ref-select" title={hint || undefined}>
    <select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>
      {options.map(([key,text])=><option key={key} value={key}>{text}</option>)}
    </select><ChevronDown size={19} aria-hidden="true"/>
  </label>;
}
function ContentState({source,copy,empty,children}) {
  if(source.loading)return <p className="fsw-ref-empty" role="status">{copy.loading}</p>;
  if(source.error)return <div className="fsw-ref-empty" role="alert"><span>{source.error.message?.startsWith("Too many")?copy.tooMany:copy.failed}</span><button type="button" onClick={source.retry}>{copy.retry}</button></div>;
  return empty ? <p className="fsw-ref-empty">{empty}</p> : children;
}
function SummaryCard({title,source,copy,empty,rows,format,control}) {
  return <article className="fsw-ref-card fsw-ref-summary">
    <header className="fsw-ref-card-head"><h2>{title}</h2>{control}</header>
    <ContentState source={source} copy={copy} empty={rows.length===0?empty:null}>
      <ul className="fsw-ref-breakdown">{rows.map((row,i)=><li key={row.label}>
        <span className="fsw-ref-dot" style={{background:COLORS[i%COLORS.length]}}/>
        <span className="fsw-ref-label">{row.label}</span><strong>{format(row.value)}</strong>
      </li>)}</ul>
    </ContentState>
  </article>;
}
function ReviewDate({value,locale}) {
  const d=new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value))?value+"T12:00:00":value);
  return Number.isNaN(d.getTime())?"—":d.toLocaleDateString(locale,{month:"short",day:"2-digit",year:"numeric"});
}
function RecordRows({rows,type,copy,locale}) {
  return <ul className="fsw-ref-records">{rows.map((row,i)=><li key={row.id}>
    {type==="activity"?<span className="fsw-ref-activity-icon"><Activity size={24} aria-hidden="true"/></span>:<span className={"fsw-ref-avatar "+AVATARS[i%AVATARS.length]}>{initials(row.name)||"—"}</span>}
    <div className="fsw-ref-record-copy"><strong>{row.name}</strong><small>{type==="activity"?row.status:copy.review}</small></div>
    <time dateTime={type==="activity"?row.at:row.date}>{type==="activity"?relativeTime(row.at):<ReviewDate value={row.date} locale={locale}/>}</time>
  </li>)}</ul>;
}
function AllRecordsDialog({type,title,rows,copy,locale,onClose}) {
  const ref=useRef(null), titleId=useId();
  const [page,setPage]=useState(1), pageSize=10, pages=Math.max(1,Math.ceil(rows.length/pageSize));
  useEffect(()=>{
    const dialog=ref.current; if(!dialog?.open)dialog?.showModal();
    return ()=>{if(dialog?.open)dialog.close();};
  },[]);
  const safePage=Math.min(page,pages);
  return <dialog ref={ref} className="fsw-ref-dialog" aria-labelledby={titleId} onCancel={e=>{e.preventDefault();onClose();}} onClick={e=>{if(e.target===e.currentTarget)onClose();}}>
    <div className="fsw-ref-dialog-inner">
      <header className="fsw-ref-card-head"><h2 id={titleId}>{title}</h2><button type="button" className="fsw-ref-dialog-close" aria-label={copy.close} onClick={onClose}><X size={20}/></button></header>
      {rows.length?<RecordRows rows={rows.slice((safePage-1)*pageSize,safePage*pageSize)} type={type} copy={copy} locale={locale}/>:<p className="fsw-ref-empty">{type==="activity"?copy.noActivity:"—"}</p>}
      {pages>1&&<nav className="fsw-ref-page-controls" aria-label={title}>
        <button type="button" disabled={safePage<=1} onClick={()=>setPage(safePage-1)}>{copy.previous}</button><span>{safePage} / {pages}</span><button type="button" disabled={safePage>=pages} onClick={()=>setPage(safePage+1)}>{copy.next}</button>
      </nav>}
    </div>
  </dialog>;
}

// The parent supplies either the real permission-scoped API or the demo-only adapter.
export default function FinancialOverviewSection({api,refreshKey,guardScope=false}) {
  const {t,i18n}=useTranslation();
  const locale=i18n.resolvedLanguage||i18n.language||"en";
  const copy=COPY[locale.split("-")[0]]||COPY.en;
  const desktop=useDesktop();
  const apps=useRows(api,"applications",desktop,refreshKey,guardScope);
  const investments=useRows(api,"investments",desktop,refreshKey,guardScope);
  const clients=useRows(api,"clients",desktop,refreshKey,guardScope);
  const [appPeriod,setAppPeriod]=useState("this_month");
  const [portfolioPeriod,setPortfolioPeriod]=useState("this_month");
  const [activityFilter,setActivityFilter]=useState("all");
  const [reviewDays,setReviewDays]=useState(30);
  const [dialog,setDialog]=useState(null);
  useEffect(()=>{if(!desktop)setDialog(null);},[desktop]);
  const appRows=useMemo(()=>applicationBreakdown(apps.rows,appPeriod),[apps.rows,appPeriod]);
  const portfolioRows=useMemo(()=>portfolioBreakdown(investments.rows,portfolioPeriod),[investments.rows,portfolioPeriod]);
  // The demo has historically shown application activity, using its seeded and edited
  // applications rather than the client's unrelated Active/Inactive status.
  const activityRows=useMemo(()=>activities(apps.rows,activityFilter),[apps.rows,activityFilter]);
  const reviewRows=useMemo(()=>upcomingReviews(clients.rows,reviewDays),[clients.rows,reviewDays]);
  const statusOptions=useMemo(()=>[...new Set(apps.rows.map(r=>r.status).filter(Boolean))].sort().map(s=>["status:"+s,copy.status+": "+s]),[apps.rows,copy]);
  useEffect(()=>{
    if(!apps.loading&&!apps.error&&activityFilter.startsWith("status:")&&!statusOptions.some(([value])=>value===activityFilter))setActivityFilter("all");
  },[apps.loading,apps.error,activityFilter,statusOptions]);
  const activityOptions=[["all",copy.allActivity],["today",copy.today],["week",copy.week],["month",copy.month],...statusOptions];
  const periodOptions=PERIODS.map(([value])=>[value,copy[value]]);
  const reviewsOptions=REVIEW_PERIODS.map(([value])=>[value,copy.reviewDays(value)]);
  const titles={applications:t("financialWorkspace.mobileIntelligence.applicationsByStatus"),portfolio:t("financialWorkspace.mobileIntelligence.portfolioAllocation"),activity:t("financialWorkspace.mobileIntelligence.recentActivity"),reviews:t("financialWorkspace.mobileIntelligence.upcomingReviews")};
  const activityReady=!apps.loading&&!apps.error;
  const reviewReady=!clients.loading&&!clients.error;
  return <section className="fsw-ref-overview" aria-label={t("financialWorkspace.tabs.overview")}>
    <SummaryCard title={titles.applications} source={apps} copy={copy} empty={copy.noApps} rows={appRows} format={v=>Number(v).toLocaleString(locale)}
      control={<Dropdown label={titles.applications} value={appPeriod} options={periodOptions} onChange={setAppPeriod} hint={copy.applicationHint}/>}/>
    <SummaryCard title={titles.portfolio} source={investments} copy={copy} empty={copy.noPortfolio} rows={portfolioRows} format={money}
      control={<Dropdown label={titles.portfolio} value={portfolioPeriod} options={periodOptions} onChange={setPortfolioPeriod} hint={copy.portfolioHint}/>}/>
    <article className="fsw-ref-card fsw-ref-list-card">
      <header className="fsw-ref-card-head"><h2>{titles.activity}</h2><Dropdown label={titles.activity} value={activityFilter} options={activityOptions} onChange={setActivityFilter}/></header>
      <ContentState source={apps} copy={copy} empty={activityRows.length===0?copy.noActivity:null}><RecordRows rows={activityRows.slice(0,3)} type="activity" copy={copy} locale={locale}/></ContentState>
      <button type="button" className="fsw-ref-link" disabled={!activityReady} onClick={()=>setDialog("activity")}>{copy.viewActivity}<ArrowRight size={21}/></button>
    </article>
    <article className="fsw-ref-card fsw-ref-list-card">
      <header className="fsw-ref-card-head"><h2>{titles.reviews}</h2><Dropdown label={titles.reviews} value={reviewDays} options={reviewsOptions} onChange={v=>setReviewDays(Number(v))}/></header>
      <ContentState source={clients} copy={copy} empty={reviewRows.length===0?copy.noReviews(reviewDays):null}><RecordRows rows={reviewRows.slice(0,3)} type="reviews" copy={copy} locale={locale}/></ContentState>
      <button type="button" className="fsw-ref-link" disabled={!reviewReady} onClick={()=>setDialog("reviews")}>{copy.viewReviews}<ArrowRight size={21}/></button>
    </article>
    {dialog&&<AllRecordsDialog key={dialog} type={dialog} title={titles[dialog]} rows={dialog==="activity"?activityRows:reviewRows} copy={copy} locale={locale} onClose={()=>setDialog(null)}/>}
  </section>;
}
