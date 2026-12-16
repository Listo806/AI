import React,{useEffect,useMemo,useState} from "react";
import {useNavigate,useSearchParams} from "react-router-dom";
import {Users,CalendarDays,Mail,ClipboardList,Search,Filter,Download,Plus,MoreVertical,X,Stethoscope,UserRound,ChevronDown,Phone,FileText,RefreshCw,ArrowUpDown,ArrowUp,ArrowDown,Home} from "lucide-react";
import {clinicMedicalApi} from "../../api/clinicMedicalApi";
import "./ClinicMedical.css";

const date=v=>v?new Date(v).toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"}):"—";
const initials=name=>String(name||"?").trim().split(/\s+/).slice(0,2).map(v=>v[0]).join("").toUpperCase();
const emptyForm={name:"",email:"",phone:"",dateOfBirth:"",gender:"",emergencyContact:"",emergencyPhone:"",insuranceProvider:"",insuranceMemberId:"",assignedProviderId:""};
const csv=(name,rows)=>{const esc=v=>`"${String(v??"").replaceAll('"','""')}"`;const body=rows.map(r=>r.map(esc).join(",")).join("\n");const a=document.createElement("a");a.href=URL.createObjectURL(new Blob([body],{type:"text/csv;charset=utf-8"}));a.download=name;a.click();URL.revokeObjectURL(a.href)};

export default function ClinicPatients(){
 const nav=useNavigate(),[sp]=useSearchParams();
 const [rows,setRows]=useState([]),[stats,setStats]=useState({}),[meta,setMeta]=useState({page:1,pages:1,total:0});
 const [search,setSearch]=useState(""),[status,setStatus]=useState("all"),[sort,setSort]=useState("updated_desc"),[loading,setLoading]=useState(true);
 const [show,setShow]=useState(false),[filters,setFilters]=useState(false),[form,setForm]=useState(emptyForm),[providers,setProviders]=useState([]),[saving,setSaving]=useState(false),[error,setError]=useState("");
 const [expanded,setExpanded]=useState(null);
 const [columnSort,setColumnSort]=useState(null);
 const sortedRows=useMemo(()=>{
  if(!columnSort)return rows;
  const {key,direction}=columnSort;
  return [...rows].sort((a,b)=>{
   const x=a[key],y=b[key];
   if(x==null||x==="")return y==null||y===""?0:1;
   if(y==null||y==="")return -1;
   const cmp=key==="balance"?Number(x)-Number(y):key==="followUpRequired"?Number(x)-Number(y):["lastAppointment","nextAppointment"].includes(key)?new Date(x)-new Date(y):String(x).localeCompare(String(y),undefined,{numeric:true,sensitivity:"base"});
   return direction==="asc"?cmp:-cmp;
  });
 },[rows,columnSort]);
 const columnKeys=["name","medicalRecordNo","providerName","lastAppointment","nextAppointment","followUpRequired","balance","patientStatus"];
 const changeColumnSort=key=>setColumnSort(prev=>({key,direction:prev?.key===key&&prev.direction==="asc"?"desc":"asc"}));
 const followUp=sp.get("followUp")||"";
 const action=sp.get("action")||"";
 const view=sp.get("view")||"";
 const selectingConsultation=action==="start-consultation";
 const profilesView=view==="profiles";
 const load=async(page=1)=>{
  setLoading(true);
  setError("");
  try{
   const statsRes=await clinicMedicalApi.patientStats();
   const y=statsRes?.data??statsRes??{};
   setStats(y);

   const shouldFilterFollowUp=
    followUp==="yes" && Number(y?.followUpRequired||0)>0;

   const patientsRes=await clinicMedicalApi.patients({
    page,
    limit:7,
    search,
    status:status==="all"?"":status,
    sort,
    followUp:shouldFilterFollowUp?"yes":"",
   });

   const x=patientsRes?.data??patientsRes??{};
   setRows(Array.isArray(x?.items)?x.items:[]);
   setMeta(x?.meta||{page:1,pages:1,total:0});
  }catch(e){
   setError(e?.response?.data?.message||e?.message||"Could not load patients");
  }finally{
   setLoading(false);
  }
 };
 useEffect(()=>{clinicMedicalApi.providers().then(r=>setProviders((r?.data??r)||[])).catch(()=>{})},[]);
 useEffect(()=>{const t=setTimeout(()=>load(1),250);return()=>clearTimeout(t)},[search,status,sort,followUp]);
 const openPatient=async patient=>{
  if(!selectingConsultation){nav(`/dashboard/clinic-medical/patients/${patient.id}`);return}
  setSaving(true);setError("");
  try{const r=await clinicMedicalApi.createConsultation({patientId:patient.id});const z=r?.data??r;if(!z?.id)throw new Error("Consultation was created without an id");nav(`/dashboard/clinic-medical/consultations/${z.id}`)}catch(e){setError(e?.response?.data?.message||e?.message||"Could not start consultation")}finally{setSaving(false)}
 };
 const create=async e=>{e.preventDefault();if(!form.name.trim())return;setSaving(true);setError("");try{await clinicMedicalApi.createPatient(form);setShow(false);setForm(emptyForm);await load(1)}catch(e){setError(e?.response?.data?.message||e?.message||"Could not add patient")}finally{setSaving(false)}};
 const exportRows=()=>csv(`clinic-patients-${new Date().toISOString().slice(0,10)}.csv`,[["Patient","MRN","Email","Phone","Provider","Last Appointment","Next Appointment","Follow-Up","Balance","Status"],...rows.map(p=>[p.name,p.medicalRecordNo,p.email,p.phone,p.providerName,p.lastAppointment,p.nextAppointment,p.followUpRequired?"Yes":"No",p.balance,p.patientStatus])]);
 const pageButtons=useMemo(()=>{const n=Math.max(1,Number(meta.pages||1)),p=Math.max(1,Number(meta.page||1));return [...new Set([1,p-1,p,p+1,n])].filter(v=>v>=1&&v<=n)},[meta]);
 return <div className="cm patients cm-layout-v1 cm-patients-v1">
  <div className="cm-top"><div className="cm-heading patient-title">{selectingConsultation?<Stethoscope/>:<Plus/>}<h1>{selectingConsultation?"Clinical Consultation":profilesView?"Patient Profiles":"Patients"}</h1></div><div className="cm-actions">{selectingConsultation?<button onClick={()=>nav("/dashboard/clinic-medical")}>Cancel</button>:<><button onClick={exportRows} disabled={!rows.length}><Download/>Export Patients</button><button className="primary" onClick={()=>setShow(true)}><Plus/>Add Patient</button></>}</div></div>
  <nav className="cm-layout-tabs" aria-label="Clinical workspace">{[["Overview",Home,"/dashboard/clinic-medical"],["Patients",Users,"/dashboard/clinic-medical/patients"],["Consultations",ClipboardList,"/dashboard/clinic-medical/patients?action=start-consultation"],["Calendar",CalendarDays,"/dashboard/calendar?workspace_id=clinic-medical"]].map(([label,I,url])=><button key={label} type="button" className={label===(selectingConsultation?"Consultations":"Patients")?"active":""} onClick={()=>nav(url)}><I/>{label}</button>)}</nav>
  {error&&<div className="cm-error">{error}</div>}
  {selectingConsultation&&<p className="cm-select-intro">Select a patient to start.</p>}
  <div className="cm-patient-tools"><label className="cm-search"><Search/><input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search patients by name, phone, email, or medical record number..."/></label>{!selectingConsultation&&<><button aria-expanded={filters} onClick={()=>setFilters(v=>!v)}><Filter/>Filters</button><select value={sort} onChange={e=>{setColumnSort(null);setSort(e.target.value)}}><option value="updated_desc">Sort: Recent</option><option value="name_asc">Name A-Z</option><option value="next_asc">Next Appointment</option></select></>}</div>
  {filters&&!selectingConsultation&&<div className="cm-filterbar"><select value={status} onChange={e=>setStatus(e.target.value)}><option value="all">All Patients</option><option>Active</option><option>Follow-Up</option><option>Inactive</option></select>{followUp==="yes"&&<button onClick={()=>nav("/dashboard/clinic-medical/patients")}>Clear Follow-Up Filter</button>}<button onClick={()=>{setSearch("");setStatus("all");setSort("updated_desc");setColumnSort(null)}}>Reset Filters</button></div>}
  <div className={`cm-patient-scroll${selectingConsultation?" cm-select-scroll":""}`}><div className={selectingConsultation?"cm-patient-list selecting":"cm-patient-list"}><div className="cm-patient-row cm-patient-head">{(selectingConsultation?["Patient","Medical Record No.","Assigned Provider",""]:["Patient","Medical Record No.","Assigned Provider","Last Appointment","Next Appointment","Follow-Up","Balance","Status"]).map((v,i)=>{const key=columnKeys[i],active=columnSort?.key===key;const Icon=active?(columnSort.direction==="asc"?ArrowUp:ArrowDown):ArrowUpDown;return selectingConsultation?<span key={i}>{v}</span>:<button key={key} type="button" className={`cm-column-sort${active?" is-sorted":""}`} title={`Sort current page by ${v}`} aria-label={`Sort current page by ${v}${active?`, ${columnSort.direction}`:""}`} onClick={()=>changeColumnSort(key)}><span>{v}</span><Icon aria-hidden="true"/></button>})}</div>{loading?<div className="cm-empty">Loading patients…</div>:rows.length?sortedRows.map(p=><article key={p.id} className={!selectingConsultation&&expanded===p.id?"is-expanded":""}><div className="cm-patient-row"><button className="cm-patient-name" onClick={()=>selectingConsultation?openPatient(p):setExpanded(expanded===p.id?null:p.id)} disabled={saving}>{!selectingConsultation&&<ChevronDown style={{transform:expanded===p.id?"none":"rotate(-90deg)"}}/>}<UserRound/>{p.name}</button><span>{p.medicalRecordNo||"—"}</span><span>{p.providerName||"Unassigned"}</span>{selectingConsultation?<button className="primary" disabled={saving} onClick={()=>openPatient(p)}><Stethoscope/>Select Patient</button>:<><span>{date(p.lastAppointment)}</span><span>{date(p.nextAppointment)}</span><span>{p.followUpRequired?"Yes":"No"}</span><span>${Number(p.balance||0).toFixed(2)}</span><span><i className={`patient-status ${String(p.patientStatus||"Active").toLowerCase().replaceAll(" ","-")}`}>{p.patientStatus||"Active"}</i></span></>}</div>{!selectingConsultation&&expanded===p.id&&<div className="cm-patient-detail"><div className="cm-patient-info"><button className="cm-patient-identity" onClick={()=>openPatient(p)}><i>{initials(p.name)}</i><div><strong>{p.name}</strong><small>DOB: {date(p.dateOfBirth)} · {p.gender||"—"}</small></div></button><div className="cm-info-cell"><Phone/><div><small>Phone</small><span>{p.phone||"—"}</span></div></div><div className="cm-info-cell"><Mail/><div><small>Email</small><span>{p.email||"—"}</span></div></div><div className="cm-info-cell"><ClipboardList/><div><small>Medical Record No.</small><span>{p.medicalRecordNo||"—"}</span></div></div><div className="cm-info-cell"><UserRound/><div><small>Assigned Provider</small><span>{p.providerName||"Unassigned"}</span></div></div></div><div className="cm-folder-links">{[["Appointments",CalendarDays],["Consultations",ClipboardList],["Documents",FileText],["Follow-ups",RefreshCw]].map(([label,I])=><button key={label} onClick={()=>nav(`/dashboard/clinic-medical/patients/${p.id}?tab=${encodeURIComponent(label)}`)}><I/>{label}</button>)}</div></div>}</article>):<div className="cm-empty">No patients found.</div>}</div></div>
  {(!selectingConsultation||Number(meta.pages||1)>1)&&<footer className="cm-patient-footer"><span>Showing {rows.length?(Number(meta.page||1)-1)*7+1:0}–{rows.length?(Number(meta.page||1)-1)*7+rows.length:0} of {meta.total||0} patients</span><div><button disabled={Number(meta.page||1)<=1} onClick={()=>load(Number(meta.page||1)-1)}>‹</button>{pageButtons.map(n=><button key={n} className={n===Number(meta.page||1)?"page-active":""} onClick={()=>load(n)}>{n}</button>)}<button disabled={Number(meta.page||1)>=Number(meta.pages||1)} onClick={()=>load(Number(meta.page||1)+1)}>›</button></div></footer>}
  {show&&<div className="cm-modal-bg" onMouseDown={()=>!saving&&setShow(false)}><form className="cm-modal cm-patient-modal" onMouseDown={e=>e.stopPropagation()} onSubmit={create}><div className="cm-modal-title"><h2>Add Patient</h2><button type="button" onClick={()=>setShow(false)}><X/></button></div>
   <label>Full Name<input autoFocus required value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>Email<input type="email" value={form.email} onChange={e=>setForm({...form,email:e.target.value})}/></label><label>Phone<input value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></label><label>Date of Birth<input type="date" value={form.dateOfBirth} onChange={e=>setForm({...form,dateOfBirth:e.target.value})}/></label>
   <label>Gender<select value={form.gender} onChange={e=>setForm({...form,gender:e.target.value})}><option value="">Select</option><option>Female</option><option>Male</option><option>Non-binary</option><option>Prefer not to say</option></select></label><label>Assigned Provider<select value={form.assignedProviderId} onChange={e=>setForm({...form,assignedProviderId:e.target.value})}><option value="">Unassigned</option>{providers.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
   <label>Emergency Contact<input value={form.emergencyContact} onChange={e=>setForm({...form,emergencyContact:e.target.value})}/></label><label>Emergency Phone<input value={form.emergencyPhone} onChange={e=>setForm({...form,emergencyPhone:e.target.value})}/></label><label>Insurance Provider<input value={form.insuranceProvider} onChange={e=>setForm({...form,insuranceProvider:e.target.value})}/></label><label>Insurance Member ID<input value={form.insuranceMemberId} onChange={e=>setForm({...form,insuranceMemberId:e.target.value})}/></label>
   <div className="cm-modal-actions"><button type="button" onClick={()=>setShow(false)}>Cancel</button><button className="primary" disabled={saving}>{saving?"Adding…":"Add Patient"}</button></div></form></div>}
 </div>
}