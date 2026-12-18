import React, {useEffect, useState} from "react";
import insuranceApi from "../../api/insuranceApi";
import {CalendarDays, FileCheck2, Zap, ChevronDown, ArrowRight, ShieldCheck, ClipboardList, CalendarClock, ReceiptText} from "lucide-react";
import InsuranceWorkModal from "./InsuranceWorkModal";

const money=value=>value==null?"—":Number(value).toLocaleString("en-US",{style:"currency",currency:"USD"});
const date=value=>value?new Date(/^\d{4}-\d{2}-\d{2}$/.test(String(value))?value+"T12:00:00":value).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"—";
const icons={Policy:ShieldCheck,Claim:ClipboardList,Quote:FileCheck2,Renewal:CalendarClock};
const POLICY_PERIODS = [
 ["this_month", "This Month"],
 ["last_month", "Last Month"],
 ["last_30_days", "Last 30 Days"],
 ["all", "All time"],
];
const palette=["#3b82f6","#2563eb","#4cc38a","#72d0aa","#7c3aed","#a8b0bd"];
function ActivityList({rows}){
 return rows.length?<div className="iw-v4-activity-list">{rows.map((a,i)=>{const Icon=icons[a.kind]||ReceiptText;return <div key={`${a.kind}-${a.when}-${i}`}><span><Icon size={17}/></span><div><strong>{a.title}</strong>{a.subtitle&&<small>{a.subtitle}</small>}</div><time>{date(a.when)}</time></div>;})}</div>:<div className="iw-v4-overview-empty"><Zap size={38}/><span>No recent activity</span></div>;
}
export default function InsuranceOverviewDesktop({stats,statsError,onRetry,onGoTo,onViewPolicy}){
 const [days,setDays]=useState(30);
 const [activityType,setActivityType]=useState("all");
 const [activityOpen,setActivityOpen]=useState(false);
 const renewals=(stats?.upcomingRenewals||[]).filter(r=>Number(r.daysLeft)<=days);
 const [policyPeriod,setPolicyPeriod]=useState("this_month");
 const [policyBreakdown,setPolicyBreakdown]=useState(null);
 const [policyError,setPolicyError]=useState(false);
 const [policyRetry,setPolicyRetry]=useState(0);
 useEffect(()=>{
   let cancelled=false;
   setPolicyBreakdown(null);
   setPolicyError(false);
   insuranceApi.getPoliciesByType(policyPeriod).then(data=>{
     if(cancelled)return;
     if(data?.period!==policyPeriod || !Array.isArray(data?.policiesByType)) {
       setPolicyError(true);
       return;
     }
     setPolicyBreakdown(data);
   }).catch(()=>{if(!cancelled)setPolicyError(true);});
   return ()=>{cancelled=true;};
 },[policyPeriod,policyRetry,stats]);
 const breakdownReady=policyBreakdown?.period===policyPeriod;
 const policies=breakdownReady?policyBreakdown.policiesByType:[];
 const recent=(stats?.recentActivity||[]).filter(r=>activityType==="all"||r.kind===activityType);
 const summaryState=statsError?<><span>Could not load summary.</span><button type="button" className="iw-v4-link" onClick={onRetry}>Retry</button></>:"Loading summary…";
 const total=policies.reduce((sum,row)=>sum+(Number(row.count)||0),0);
 let offset=0;
 const donut=total?`conic-gradient(${policies.filter(row=>Number(row.count)>0).map((row,i)=>{const start=offset;offset+=Number(row.count)/total*100;return `${palette[i%palette.length]} ${start}% ${offset}%`;}).join(",")})`:"transparent";
 return <div className="iw-v4-desktop-overview">
  {stats && statsError && <div className="iw-v4-summary-alert" role="status">Could not refresh summary. Showing last loaded data. <button type="button" className="iw-v4-link" onClick={onRetry}>Retry</button></div>}
  <div className="iw-v4-overview-card iw-v4-upcoming">
   <div className="iw-v4-overview-head"><h2>Upcoming Renewals</h2><div className="iw-v4-overview-head-actions">
    <label className="iw-v4-select"><select aria-label="Upcoming renewal period" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,14,30].map(n=><option key={n} value={n}>Next {n} Days</option>)}</select><ChevronDown size={15}/></label>
    <button className="iw-v4-link" type="button" onClick={()=>onGoTo("Renewals")}>View all renewals <ArrowRight size={17}/></button>
   </div></div>
   <div className="iw-v4-overview-table-wrap"><table className="iw-v4-overview-table"><thead><tr><th>Policy Number</th><th>Client</th><th>Policy Type</th><th>Renewal Date</th><th>Premium</th></tr></thead><tbody>
    {!stats?<tr><td colSpan={5}><div className="iw-v4-overview-empty">{summaryState}</div></td></tr>:renewals.length?renewals.map(r=><tr key={r.id||r.policyNumber}><td><button className="iw-v4-link" type="button" onClick={()=>onViewPolicy(r.id)}>{r.policyNumber||"—"}</button></td><td>{r.customer||"—"}</td><td>{r.policyType||"—"}</td><td>{date(r.date)}</td><td>{money(r.premium)}</td></tr>):<tr><td colSpan={5}><div className="iw-v4-overview-empty"><CalendarDays size={31}/><span>No renewals in the next {days} days</span></div></td></tr>}
   </tbody></table></div>
  </div>
  <div className="iw-v4-overview-card">
   <div className="iw-v4-overview-head"><h2>Policies by Type</h2>
    <label className="iw-v4-select"><select aria-label="Policies by type period" value={policyPeriod}
      onChange={e=>{setPolicyBreakdown(null);setPolicyError(false);setPolicyPeriod(e.target.value);}}>
      {POLICY_PERIODS.map(([value,label])=><option key={value} value={value}>{label}</option>)}
    </select><ChevronDown size={15}/></label>
   </div>
   {policyError?<div className="iw-v4-overview-empty" role="alert"><span>Could not load policies by type.</span><button type="button" className="iw-v4-link" onClick={()=>{setPolicyError(false);setPolicyRetry(n=>n+1);}}>Retry</button></div>:!breakdownReady?<div className="iw-v4-overview-empty" role="status">Loading policies…</div>:!total?<div className="iw-v4-overview-empty"><FileCheck2 size={40}/><span>{policyPeriod==="all"?"No policies yet":"No policies in this period"}</span></div>:<div className="iw-v4-policy-type-layout"><div className="insurance-ws-donut" style={{background:donut}}><b>{total}<small>Total Policies</small></b></div><div className="insurance-ws-legend">{policies.map((r,i)=><p key={r.type}><i style={{background:palette[i%palette.length]}}/><span>{r.type}</span><strong>{r.percent}% ({r.count})</strong></p>)}</div></div>}
  </div>
  <div className="iw-v4-overview-card">
   <div className="iw-v4-overview-head"><h2>Recent Activity</h2><label className="iw-v4-select"><select aria-label="Activity type" value={activityType} onChange={e=>setActivityType(e.target.value)}><option value="all">All Activity</option>{Object.keys(icons).map(k=><option key={k} value={k}>{k}</option>)}</select><ChevronDown size={15}/></label></div>
   {stats?<ActivityList rows={recent.slice(0,4)}/>:<div className="iw-v4-overview-empty">{summaryState}</div>}
   <button type="button" className="iw-v4-link iw-v4-view-activity" disabled={!stats} onClick={()=>setActivityOpen(true)}>View all activity <ArrowRight size={16}/></button>
  </div>
  <InsuranceWorkModal open={activityOpen} title="Recent Activity" subtitle="Latest activity returned by the workspace (up to 6 records)." onClose={()=>setActivityOpen(false)}><ActivityList rows={recent}/></InsuranceWorkModal>
 </div>;
}
