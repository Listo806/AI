import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Activity, Home, Folder, FileText, Settings, Plus, Search, ChevronDown, UserRound,
  Bot,
  CalendarDays,
  ClipboardList,
  Clock3,
  DollarSign,
  Download,
  Filter,
  MessageCircle,
  RefreshCw,
  Sparkles,
  Stethoscope,
  TrendingUp,
  Users,
  X,
  Zap,
} from "lucide-react";
import { clinicMedicalApi } from "../../api/clinicMedicalApi";
import "./ClinicMedical.css";

const fmtMoney = (n) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(Number(n || 0));

const fmtTime = (v) =>
  v
    ? new Date(v).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "—";

const csv = (name, rows) => {
  const esc = (v) => `"${String(v ?? "").replaceAll('"', '""')}"`;
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([rows.map((r) => r.map(esc).join(",")).join("\n")], {
      type: "text/csv;charset=utf-8",
    }),
  );
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
};

const stageLabel = (key) => {
  const labels = {
    new_inquiry: "New Inquiry",
    patient_registered: "Patient Registered",
    appointment_scheduled: "Appointment Scheduled",
    checked_in: "Checked In",
    consultation: "Consultation",
    follow_up: "Follow-Up",
  };
  return labels[key] || key.replaceAll("_", " ");
};

export default function ClinicMedicalWorkspace() {
  const nav = useNavigate();
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [scheduleStatus, setScheduleStatus] = useState("all");
  const [provider, setProvider] = useState("all");
  const [draft, setDraft] = useState({status:"all",provider:"all"});
  const [patients,setPatients] = useState([]);
  const [patientSearch,setPatientSearch] = useState("");
  const [expanded,setExpanded] = useState(null);
  const [patientError,setPatientError] = useState("");
  useEffect(()=>{let live=true; const t=setTimeout(()=>{clinicMedicalApi.patients({page:1,limit:7,search:patientSearch}).then(r=>{if(live){setPatients((r?.data??r)?.items||[]);setPatientError("");}}).catch(()=>{if(live)setPatientError("Could not load patients.");});},250);return()=>{live=false;clearTimeout(t);};},[patientSearch]);

  const load = () => {
    setLoading(true);
    setErr("");
    clinicMedicalApi
      .dashboard()
      .then((r) => setD(r?.data ?? r))
      .catch((e) =>
        setErr(
          e?.response?.data?.message ||
            e?.message ||
            "Could not load clinic dashboard",
        ),
      )
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const metrics = d?.metrics || {};
  const cards = [["Today's Appointments",metrics.todayAppointments,CalendarDays],["New Patients",metrics.newPatients,Users],["Follow-Ups Due",metrics.followUpDue,RefreshCw],["Revenue Today",fmtMoney(metrics.revenueToday),DollarSign]];

  const providers = useMemo(
    () => [
      ...new Set(
        (d?.todaySchedule || []).map((v) => v.providerName).filter(Boolean),
      ),
    ],
    [d],
  );

  const schedule = useMemo(
    () =>
      (d?.todaySchedule || []).filter(
        (a) =>
          (scheduleStatus === "all" || a.status === scheduleStatus) &&
          (provider === "all" || a.providerName === provider),
      ),
    [d, scheduleStatus, provider],
  );

  const exportDashboard = () =>
    csv(`clinic-dashboard-${new Date().toISOString().slice(0, 10)}.csv`, [
      ["Time", "Patient", "Visit Reason", "Provider", "Status"],
      ...schedule.map((a) => [
        a.startAt,
        a.patientName,
        a.title,
        a.providerName,
        a.status,
      ]),
    ]);

  const base="/dashboard/clinic-medical";
  const calendar="/dashboard/calendar?workspace_id=clinic-medical";
  return <div className="cm cm-layout-v1">
    <div className="cm-top"><div className="cm-heading"><Stethoscope/><h1>Clinical &amp; Medical</h1></div><div className="cm-actions">
      <label className="cm-date-select"><CalendarDays/><select aria-label="Schedule date" value="today" onChange={e=>{if(e.target.value==="calendar")nav(calendar)}}><option value="today">Today</option><option value="calendar">View Calendar</option></select><ChevronDown/></label>
      <div className="cm-filter-anchor" onKeyDown={e=>{if(e.key==="Escape")setShowFilters(false)}}><button aria-expanded={showFilters} className={showFilters?"active-filter":""} onClick={()=>{setDraft({status:scheduleStatus,provider});setShowFilters(v=>!v)}}><Filter/>Filters</button>
      {showFilters&&<><div className="cm-filter-dismiss" onClick={()=>setShowFilters(false)}/><div className="cm-filter-popup"><label>Schedule Status<select value={draft.status} onChange={e=>setDraft({...draft,status:e.target.value})}><option value="all">All statuses</option>{[...new Set((d?.todaySchedule||[]).map(v=>v.status).filter(Boolean))].map(v=><option key={v}>{v}</option>)}</select></label><label>Provider<select value={draft.provider} onChange={e=>setDraft({...draft,provider:e.target.value})}><option value="all">All providers</option>{providers.map(v=><option key={v}>{v}</option>)}</select></label><div><button onClick={()=>{setDraft({status:"all",provider:"all"});setScheduleStatus("all");setProvider("all");}}>Clear</button><button className="primary" onClick={()=>{setScheduleStatus(draft.status);setProvider(draft.provider);setShowFilters(false)}}>Apply</button></div></div></> }</div>
      <button onClick={exportDashboard}><Download/>Export</button><button className="primary" onClick={()=>nav(calendar+"&action=new")}><Plus/>Add Appointment</button></div></div>
    <nav className="cm-layout-tabs">{[["Overview",Home,base],["Patients",Users,base+"/patients"],["Consultations",ClipboardList,base+"/patients?action=start-consultation"],["Calendar",CalendarDays,calendar]].map(([label,I,url],i)=><button key={label} className={i===0?"active":""} onClick={()=>nav(url)}><I/>{label}</button>)}</nav>
    {err&&<div className="cm-error">{err} <button onClick={load}>Retry</button></div>}
    <div className="cm-layout-kpis">{cards.map(([label,value,I])=><section className="cm-panel" key={label}><h3><I/>{label}</h3><strong>{loading?"—":value??0}</strong></section>)}</div>
    <div className="cm-layout-grid"><section className="cm-panel"><header><h3><CalendarDays/>Today's Schedule</h3></header>
          <div className="cm-table cmd-table">
            <div className="tr th">
              <span>Time</span>
              <span>Patient</span>
              <span>Visit Reason</span>
              <span>Provider</span>
              <span>Status</span>
            </div>

            {loading ? (
              <div className="cm-empty">Loading schedule…</div>
            ) : schedule.length ? (
              schedule.slice(0, 5).map((a) => (
                <div className="tr" key={a.id}>
                  <span>{fmtTime(a.startAt)}</span>
                  <button
                    className="link"
                    onClick={() =>
                      a.patientId &&
                      nav(`/dashboard/clinic-medical/patients/${a.patientId}`)
                    }
                  >
                    {a.patientName || "Patient"}
                  </button>
                  <span>{a.title}</span>
                  <span>{a.providerName || "Unassigned"}</span>
                  <span>
                    <i className={`status ${a.status}`}>{a.status}</i>
                  </span>
                </div>
              ))
            ) : (
              <div className="cm-empty">
                {scheduleStatus === "all" && provider === "all" ? "No appointments today." : "No appointments match the current filters."}
              </div>
            )}
          </div>

</section><section className="cm-panel"><header><h3><RefreshCw/>Follow-Ups</h3></header>          <div className="cm-follow cmd-follow">
            {(d?.followUps || []).length ? (
              d.followUps.slice(0, 4).map((x) => (
                <div key={x.id}>
                  <button
                    className="link"
                    onClick={() =>
                      nav(`/dashboard/clinic-medical/patients/${x.patientId}`)
                    }
                  >
                    {x.patientName}
                  </button>
                  <span>{x.reason}</span>
                  <b>{x.dueLabel}</b>
                  <button
                    onClick={() =>
                      nav(
                        `/dashboard/whatsapp?workspace_id=clinic-medical&contact_id=${x.patientId}`,
                      )
                    }
                  >
                    Send Reminder
                  </button>
                </div>
              ))
            ) : (
              <div className="cm-empty small">No follow-ups due.</div>
            )}
          </div>
        </section>

</div>
    <section className="cm-panel cm-folders"><header><h3><Folder/>Patient Folders</h3><label className="cm-search"><Search/><input placeholder="Search patients" value={patientSearch} onChange={e=>setPatientSearch(e.target.value)}/></label></header>{patientError?<div className="cm-error">{patientError}</div>:patients.length?patients.map(p=><article key={p.id}><button className="cm-folder-title" aria-expanded={expanded===p.id} onClick={()=>setExpanded(expanded===p.id?null:p.id)}><ChevronDown/><UserRound/>{p.name}</button>{expanded===p.id&&<div className="cm-folder-links">{[["Appointments",CalendarDays],["Consultations",ClipboardList],["Documents",FileText],["Follow-ups",RefreshCw]].map(([label,I])=><button key={label} onClick={()=>nav(base+`/patients/${p.id}?tab=${encodeURIComponent(label)}`)}><I/>{label}</button>)}</div>}</article>):<div className="cm-empty small">No patients found.</div>}<button onClick={()=>nav(base+"/patients")}>View all patients</button></section>
    <section className="cm-panel cm-layout-ai"><h3><Bot/>AI Receptionist</h3><span className="cm-ready">{d?.ai?.active?"Active":"Ready"}</span><div className="cm-actions"><button onClick={()=>nav("/dashboard/whatsapp?workspace_id=clinic-medical")}><MessageCircle/>View Conversations</button><button onClick={()=>nav("/dashboard/ai-cortexa?workspace_id=clinic-medical")}><Settings/>Manage AI Agent</button></div></section>
  </div>;
}
