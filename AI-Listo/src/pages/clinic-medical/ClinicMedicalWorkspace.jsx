import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  CalendarDays, ChevronDown, ClipboardList, DollarSign, Download, Filter,
  Home, Plus, RefreshCw, Stethoscope, Users,
} from "lucide-react";
import { clinicMedicalApi } from "../../api/clinicMedicalApi";
import "./ClinicMedicalOverview.css";

const BASE = "/dashboard/clinic-medical";
const CALENDAR = "/dashboard/calendar?workspace_id=clinic-medical";
const TABS = [
  ["Overview", Home, BASE],
  ["Patients", Users, BASE + "/patients"],
  ["Consultations", ClipboardList, BASE + "/patients?action=start-consultation"],
  ["Calendar", CalendarDays, CALENDAR],
];
const EMPTY_FILTERS = { status: "all", provider: "all" };

const fmtMoney = value => value == null || value === "" || !Number.isFinite(Number(value))
  ? "—"
  : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(value));

const fmtTime = value => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "—";
};

const statusKey = value => String(value ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_");
const statusLabel = value => {
  const key = statusKey(value);
  return key ? key.split("_").filter(Boolean).map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") : "—";
};
const localDateKey = date => [date.getFullYear(), date.getMonth(), date.getDate()].join("-");
const dueLabel = (row, now = new Date()) => {
  const label = String(row.dueLabel ?? "").trim();
  if (/^overdue$/i.test(label)) return "Overdue";
  const due = row.dueAt ? new Date(row.dueAt) : null;
  if (due && !Number.isNaN(due.getTime()) && localDateKey(due) === localDateKey(now)) return "Today";
  if (/^(today|0 days?)$/i.test(label)) return "Today";
  if (/^1 days$/i.test(label)) return "1 day";
  return label || (due && !Number.isNaN(due.getTime()) ? due.toLocaleDateString("en-US", { month: "short", day: "numeric" }) : "—");
};
const dueTone = label => /^overdue$/i.test(label) ? "overdue" : /^today$/i.test(label) ? "today" : "other";
const appointmentStatusTone = status => {
  switch (statusKey(status)) {
    case "confirmed": case "scheduled": case "pending": return "scheduled";
    case "completed": case "checked_in": return "success";
    case "canceled": case "cancelled": case "no_show": case "failed": return "muted";
    default: return "neutral";
  }
};
const filterSchedule = (rows, filters) => rows.filter(row =>
  (filters.status === "all" || statusKey(row.status) === filters.status) &&
  (filters.provider === "all" || row.providerName === filters.provider)
);

// CSV preserves real, currently filtered records (no demo fallback).
const csv = (name, rows) => {
  const esc = value => {
    const text = String(value ?? "");
    // Prevent spreadsheet formula interpretation of user-entered patient/visit text.
    const safe = /^[=+\-@\t\r]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const href = URL.createObjectURL(new Blob([rows.map(row => row.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = href; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(href), 0);
};

function Metric({ label, value, Icon, description }) {
  return <section className="cmov-metric" title={description}>
    <h3><Icon aria-hidden="true"/>{label}</h3>
    <strong>{value ?? "—"}</strong>
  </section>;
}

export default function ClinicMedicalWorkspace() {
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [showFilters, setShowFilters] = useState(false);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [draft, setDraft] = useState(EMPTY_FILTERS);
  const filterRef = useRef(null);
  const filterButtonRef = useRef(null);
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true); setError("");
    try {
      const response = await clinicMedicalApi.dashboard();
      if (id !== requestId.current) return;
      const next = response?.data ?? response;
      if (!next?.metrics || !Array.isArray(next.todaySchedule) || !Array.isArray(next.followUps)) {
        throw new Error("Invalid clinic dashboard response.");
      }
      setData(next);
    } catch (e) {
      if (id !== requestId.current) return;
      setData(null);
      const message = e?.response?.data?.message || e?.message || "Could not load clinic dashboard.";
      setError(Array.isArray(message) ? message.join(" · ") : typeof message === "string" ? message : "Could not load clinic dashboard.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);
  useEffect(() => { load(); return () => { ++requestId.current; }; }, [load]);

  useEffect(() => {
    if (!showFilters) return;
    const outside = event => {
      if (!filterRef.current?.contains(event.target)) setShowFilters(false);
    };
    const escape = event => {
      if (event.key === "Escape") { setShowFilters(false); filterButtonRef.current?.focus(); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [showFilters]);

  const metrics = data?.metrics || {};
  const cards = [
    ["Today's Appointments", metrics.todayAppointments, CalendarDays],
    ["New Patients", metrics.newPatients, Users, "New patients this month"],
    ["Follow-Ups Due", metrics.followUpDue, RefreshCw, "Open follow-ups due within the next seven days, including overdue follow-ups"],
    ["Revenue Today", fmtMoney(metrics.revenueToday), DollarSign],
  ];
  const scheduleRows = data?.todaySchedule || [];
  const followUps = data?.followUps || [];
  const providers = useMemo(() => [...new Set((data?.todaySchedule || []).map(row => row.providerName).filter(Boolean))], [data]);
  const statuses = useMemo(() => [...new Set((data?.todaySchedule || []).map(row => statusKey(row.status)).filter(Boolean))], [data]);
  const schedule = useMemo(() => filterSchedule(data?.todaySchedule || [], filters), [data, filters]);
  const hasFilter = filters.status !== "all" || filters.provider !== "all";

  const openPatient = id => { if (id) nav(BASE + "/patients/" + encodeURIComponent(id)); };
  const sendReminder = id => {
    if (id) nav("/dashboard/whatsapp?workspace_id=clinic-medical&contact_id=" + encodeURIComponent(id));
  };
  const exportDashboard = () => csv(`clinic-dashboard-${new Date().toISOString().slice(0,10)}.csv`, [
    ["Time", "Patient", "Visit Reason", "Provider", "Status"],
    ...schedule.map(row => [row.startAt, row.patientName, row.title, row.providerName, row.status]),
  ]);

  return <div className="cm-overview-v4">
    <header className="cmov-header">
      <div className="cmov-heading"><Stethoscope aria-hidden="true"/><h1>Clinical &amp; Medical</h1></div>
      <div className="cmov-actions">
        <div className="cmov-date-select">
          <CalendarDays aria-hidden="true"/>
          <select aria-label="Schedule date" value="today" onChange={e => { if (e.target.value === "calendar") nav(CALENDAR); }}>
            <option value="today">Today</option><option value="calendar">View Calendar</option>
          </select>
          <ChevronDown aria-hidden="true"/>
        </div>
        <div className="cmov-filter-anchor" ref={filterRef}>
          <button type="button" ref={filterButtonRef} className={hasFilter || showFilters ? "cmov-filter-active" : ""} aria-expanded={showFilters} aria-controls={showFilters ? "cmov-filters" : undefined} onClick={() => { setDraft({...filters}); setShowFilters(value => !value); }}><Filter aria-hidden="true"/>Filters</button>
          {showFilters && <div className="cmov-filters" id="cmov-filters">
            <label>Schedule Status<select value={draft.status} onChange={e => setDraft({...draft, status:e.target.value})}><option value="all">All statuses</option>{statuses.map(value => <option value={value} key={value}>{statusLabel(value)}</option>)}</select></label>
            <label>Provider<select value={draft.provider} onChange={e => setDraft({...draft, provider:e.target.value})}><option value="all">All providers</option>{providers.map(value => <option value={value} key={value}>{value}</option>)}</select></label>
            <div className="cmov-filter-actions"><button type="button" onClick={() => { setDraft(EMPTY_FILTERS); setFilters(EMPTY_FILTERS); }}>Clear</button><button type="button" className="cmov-primary" onClick={() => { setFilters({...draft}); setShowFilters(false); filterButtonRef.current?.focus(); }}>Apply</button></div>
          </div>}
        </div>
        <button type="button" disabled={loading || !!error || !schedule.length} onClick={exportDashboard}><Download aria-hidden="true"/>Export</button>
        <button type="button" className="cmov-primary" onClick={() => nav(CALENDAR + "&action=new")}><Plus aria-hidden="true"/>Add Appointment</button>
      </div>
    </header>

    <nav className="cmov-tabs" aria-label="Clinical workspace">
      {TABS.map(([label, Icon, url], index) => <button type="button" key={label} className={index === 0 ? "is-active" : ""} aria-current={index === 0 ? "page" : undefined} onClick={() => nav(url)}><Icon aria-hidden="true"/>{label}</button>)}
    </nav>

    {error && <div className="cmov-error" role="alert"><span>{error}</span><button type="button" onClick={load}>Retry</button></div>}

    <div className="cmov-kpis">{cards.map(([label, value, Icon, description]) => <Metric key={label} label={label} value={loading || error ? "—" : value} Icon={Icon} description={description}/>)}</div>

    <div className="cmov-panels">
      <section className="cmov-panel" aria-labelledby="cmov-schedule-title">
        <header><CalendarDays aria-hidden="true"/><h2 id="cmov-schedule-title">Today's Schedule</h2></header>
        <div className="cmov-table-scroll" role="region" aria-label="Today's schedule" tabIndex={0}>
          <table className="cmov-table cmov-schedule-table">
            <colgroup><col/><col/><col/><col/><col/></colgroup>
            <thead><tr><th scope="col">Time</th><th scope="col">Patient</th><th scope="col">Visit Reason</th><th scope="col">Provider</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {loading || error || !schedule.length ? <tr><td colSpan={5} className="cmov-empty">{loading ? "Loading schedule…" : error ? "Schedule unavailable." : hasFilter ? "No appointments match the current filters." : "No appointments today."}</td></tr> :
                schedule.map(row => <tr key={row.id}>
                  <td>{fmtTime(row.startAt)}</td>
                  <td>{row.patientId ? <button type="button" className="cmov-patient-link" onClick={() => openPatient(row.patientId)}>{row.patientName || "Patient"}</button> : row.patientName || "Patient"}</td>
                  <td>{row.title || "—"}</td>
                  <td>{row.providerName || "Unassigned"}</td>
                  <td><span className={`cmov-pill ${appointmentStatusTone(row.status)}`}>{statusLabel(row.status)}</span></td>
                </tr>)}
            </tbody>
          </table>
        </div>
        {!loading && !error && !hasFilter && Number(metrics.todayAppointments) > scheduleRows.length && <div className="cmov-more"><button type="button" onClick={() => nav(CALENDAR)}>View all appointments <span aria-hidden="true">›</span></button></div>}
      </section>

      <section className="cmov-panel cmov-follow-panel" aria-labelledby="cmov-follow-title">
        <header><RefreshCw aria-hidden="true"/><h2 id="cmov-follow-title">Follow-Ups Due</h2></header>
        <div className="cmov-table-scroll" role="region" aria-label="Follow-ups due" tabIndex={0}>
          <table className="cmov-table cmov-follow-table">
            <colgroup><col/><col/><col/><col/></colgroup>
            <thead><tr><th scope="col">Patient</th><th scope="col">Reason</th><th scope="col">Due</th><th scope="col" aria-label="Actions"/></tr></thead>
            <tbody>
              {loading || error || !followUps.length ? <tr><td colSpan={4} className="cmov-empty">{loading ? "Loading follow-ups…" : error ? "Follow-ups unavailable." : "No follow-ups due."}</td></tr> :
                followUps.map(row => {
                  const label = dueLabel(row);
                  return <tr key={row.id}>
                    <td>{row.patientId ? <button type="button" className="cmov-patient-link cmov-follow-link" onClick={() => openPatient(row.patientId)}>{row.patientName || "Patient"}</button> : row.patientName || "Patient"}</td>
                    <td>{row.reason || "—"}</td>
                    <td><span className={`cmov-due ${dueTone(label)}`}>{label}</span></td>
                    <td><button type="button" className="cmov-reminder" disabled={!row.patientId} onClick={() => sendReminder(row.patientId)}>Send Reminder</button></td>
                  </tr>;
                })}
            </tbody>
          </table>
        </div>
        {!loading && !error && Number(metrics.followUpDue) > followUps.length && <div className="cmov-more"><button type="button" onClick={() => nav(BASE + "/patients?followUp=yes")}>View patients requiring follow-up <span aria-hidden="true">›</span></button></div>}
      </section>
    </div>
  </div>;
}
