import React, {useState, useEffect, useRef} from "react";
import {Search, Filter, Table2, List, CalendarDays, MoreHorizontal, ChevronDown, Plus, Upload, Download, RotateCcw, Check, Tag, Layers, ShieldCheck, UserRound, Calendar} from "lucide-react";
import CarrierPicker from "./CarrierPicker";

const STATUS = ["Pending","Active","Expiring","Renewed","Cancelled","Lapsed","Expired"];
export const hasPolicyFilters = (f) => Boolean(f.status || f.policyType || f.carrier?.id);
const csvCell = (v) => {
  const s = String(v ?? "");
  return '"' + (/^[\s]*[=+\-@]|^[\t\r\n]/.test(s) ? "'" + s : s).replace(/"/g,'""') + '"';
};
function exportPolicies(rows) {
  const data = [["Policy #","Policyholder","Policy Type","Carrier","Coverage Period","Premium","Status","Next Billing","Agent"],
    ...rows.map(r=>[r.id,r.holder,r.type,r.carrier,r.period,r.premium,r.status,r.billing,r.agent])];
  const url=URL.createObjectURL(new Blob(["\uFEFF",data.map(row=>row.map(csvCell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a"); a.href=url; a.download="insurance-policies-current-page.csv";
  document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export default function InsurancePolicyToolbar({search,onSearch,filters,onFilters,types,view,onView,onCreate,rows,loading,error}) {
  const [menu,setMenu]=useState("");
  const [field,setField]=useState("");
  const root=useRef(null);
  useEffect(()=>{
    if(!menu)return;
    const close=e=>{if(!root.current?.contains(e.target)){setMenu("");setField("");}};
    const key=e=>{if(e.key==="Escape"){setMenu("");setField("");}};
    document.addEventListener("pointerdown",close);document.addEventListener("keydown",key);
    return()=>{document.removeEventListener("pointerdown",close);document.removeEventListener("keydown",key);};
  },[menu]);
  const toggle=name=>{setMenu(m=>m===name?"":name);setField("");};
  const update=(key,value)=>onFilters({...filters,[key]:value});
  const reset=()=>{onSearch("");onFilters({status:"",policyType:"",carrier:null});setField("");setMenu("");};
  const options=(key,items)=>(
    <div className="iw-v4-filter-options">
      {["",...items].map(value=><button type="button" key={value} aria-pressed={filters[key]===value} onClick={()=>{update(key,value);setField("");}}>
        {value || "All"} {filters[key]===value && <Check size={15}/>}
      </button>)}
    </div>
  );
  return <div className="iw-v4-toolbar iw-v4-policy-toolbar" ref={root}>
    <label className="iw-v4-search"><Search size={18}/><input aria-label="Search policies" value={search} onChange={e=>onSearch(e.target.value)} placeholder="Search policies..."/></label>
    <div className="iw-v4-toolbar-actions">
      <div className="iw-v4-dropdown">
        <button type="button" className={hasPolicyFilters(filters)?"iw-v4-has-filter":""} aria-expanded={menu==="filters"} onClick={()=>toggle("filters")}><Filter size={17}/> Filters <ChevronDown size={14}/></button>
        {menu==="filters" && <div className="iw-v4-menu iw-v4-filter-menu">
          <button type="button" aria-expanded={field==="status"} onClick={()=>setField(f=>f==="status"?"":"status")}><Tag size={16}/> Status {filters.status && <Check size={13}/>}<ChevronDown size={13}/></button>
          {field==="status" && options("status",STATUS)}
          <button type="button" aria-expanded={field==="policyType"} onClick={()=>setField(f=>f==="policyType"?"":"policyType")}><Layers size={16}/> Policy Type {filters.policyType && <Check size={13}/>}<ChevronDown size={13}/></button>
          {field==="policyType" && options("policyType",types)}
          <button type="button" aria-expanded={field==="carrier"} onClick={()=>setField(f=>f==="carrier"?"":"carrier")}><ShieldCheck size={16}/> Carrier {filters.carrier && <Check size={13}/>}<ChevronDown size={13}/></button>
          {field==="carrier" && <div className="iw-v4-carrier-filter"><CarrierPicker value={filters.carrier} onChange={v=>update("carrier",v)}/></div>}
          <button type="button" disabled title="Agent filter is not supported by the current API"><UserRound size={16}/> Agent <ChevronDown size={13}/></button>
          <button type="button" disabled title="Date range filter is not supported by the current API"><Calendar size={16}/> Date Range <ChevronDown size={13}/></button>
          <button type="button" className="iw-v4-reset" onClick={reset}><RotateCcw size={16}/> Reset</button>
        </div>}
      </div>
      <div className="iw-v4-dropdown">
        <button type="button" aria-expanded={menu==="view"} onClick={()=>toggle("view")}><Table2 size={17}/> View <ChevronDown size={14}/></button>
        {menu==="view" && <div className="iw-v4-menu">
          {[["table","Table",Table2],["list","List",List],["calendar","Calendar",CalendarDays]].map(([key,label,Icon])=><button type="button" aria-pressed={view===key} key={key} onClick={()=>{onView(key);setMenu("");}}><Icon size={16}/>{label}{view===key&&<Check size={15}/>}</button>)}
        </div>}
      </div>
      <div className="iw-v4-dropdown">
        <button type="button" aria-expanded={menu==="more"} onClick={()=>toggle("more")}><MoreHorizontal size={18}/> More <ChevronDown size={14}/></button>
        {menu==="more" && <div className="iw-v4-menu">
          <button type="button" disabled title="The current API does not support bulk import"><Upload size={16}/> Import</button>
          <button type="button" disabled={loading||!!error||!rows.length} onClick={()=>{exportPolicies(rows);setMenu("");}} title="Export current page"><Download size={16}/> Export</button>
        </div>}
      </div>
      <button type="button" className="iw-v4-primary" onClick={onCreate}><Plus size={18}/> New Policy</button>
    </div>
  </div>;
}

export function InsurancePolicyAlternateView({view,rows,loading,error,onView,onEdit,onCreate}) {
  const [month,setMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  if(view==="table")return null;
  if(loading||error||!rows.length)return <div className="iw-v4-policy-alternate"><div className="iw-v4-empty"><ShieldCheck size={48}/><strong>{loading?"Loading policies...":error||"No policies found."}</strong>{!loading&&!error&&<button className="iw-v4-primary" onClick={onCreate}><Plus size={16}/> New Policy</button>}</div></div>;
  if(view==="list")return <div className="iw-v4-policy-alternate iw-v4-policy-list">
    {rows.map(r=><article key={r.uuid}><div><strong>{r.id}</strong><span>{r.holder} · {r.type}</span></div><div><strong>{r.carrier}</strong><span>{r.period}</span></div><div><strong>${r.premium.toLocaleString("en-US",{minimumFractionDigits:2})}</strong><span>{r.status}</span></div><div><button type="button" onClick={()=>onView(r.uuid)}>View</button><button type="button" onClick={()=>onEdit(r.uuid)}>Edit</button></div></article>)}
  </div>;
  const year=month.getFullYear(), m=month.getMonth(), start=new Date(year,m,1).getDay(), count=new Date(year,m+1,0).getDate();
  const cells=Array.from({length:Math.ceil((start+count)/7)*7},(_,i)=>new Date(year,m,i-start+1));
  const key=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,"0")}-${String(date.getDate()).padStart(2,"0")}`;
  return <div className="iw-v4-policy-alternate iw-v4-policy-calendar">
    <div className="iw-v4-calendar-head"><div><strong>{month.toLocaleDateString("en-US",{month:"long",year:"numeric"})}</strong><small>Next billing and coverage end · current page</small></div><div><button type="button" onClick={()=>setMonth(new Date(year,m-1,1))} aria-label="Previous month">‹</button><button type="button" onClick={()=>setMonth(new Date(new Date().getFullYear(),new Date().getMonth(),1))}>Today</button><button type="button" onClick={()=>setMonth(new Date(year,m+1,1))} aria-label="Next month">›</button></div></div>
    <div className="iw-v4-calendar-grid">
      {["Sun","Mon","Tue","Wed","Thu","Fri","Sat"].map(d=><b key={d}>{d}</b>)}
      {cells.map(d=><div key={key(d)} className={d.getMonth()!==m?"outside":""}><span>{d.getDate()}</span>{rows.flatMap(r=>[[r.billingDate,"Billing"],[r.endDate,"Coverage end"]].filter(([v])=>v===key(d)).map(([,label])=><button type="button" key={r.uuid+label} title={r.holder} onClick={()=>onView(r.uuid)}>{r.id} · {label}</button>))}</div>)}
    </div>
  </div>;
}
