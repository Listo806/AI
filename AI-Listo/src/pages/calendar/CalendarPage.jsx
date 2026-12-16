import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  Bell,
  CalendarDays,
  CalendarRange,
  CalendarCheck2,
  CheckCircle2,
  Clock3,
  XCircle,
  Sparkles,
  Settings,
  ChevronLeft,
  ChevronRight,
  Plus,
  List,
  Search,
  Filter,
  Users,
  Timer,
  Bot,
  UserRound,
  MapPin,
  Coffee,
  BriefcaseBusiness,
  SlidersHorizontal,
  MessageCircle,
  Phone,
  MoreHorizontal,
  ChevronDown, X
} from "lucide-react";
import "./CalendarPage.css";
import "./CalendarReference.css";
import { useAuth } from "../../context/AuthContext";
import workspaceApi from "../../api/workspaceApi";
import {
  fetchAppointments,
  fetchAppointmentStats,
  createAppointment,
  updateAppointment,
  deleteAppointment,
  fetchTeamMembers,
  searchCrm,
  fetchProperties,
  fetchAppointmentActivity,
} from "../../api/calendarApi";

// How each logged action reads in the appointment Activity list.
const ACTION_VERB = {
  created: "created this appointment",
  updated: "updated the appointment",
  rescheduled: "rescheduled the appointment",
  canceled: "canceled the appointment",
};

// Meeting types. Labels match what the client asked for; keys are unchanged so
// existing appointments keep their type.
const TYPES = [
  { key: "showing", label: "Showing", color: "#16a34a", bg: "#f0fdf4" },
  { key: "consultation", label: "Consultation", color: "#7c3aed", bg: "#f5f3ff" },
  { key: "call", label: "Follow-up Call", color: "#d97706", bg: "#fffbeb" },
  { key: "meeting", label: "Team Meeting", color: "#2563eb", bg: "#eff6ff" },
  { key: "other", label: "Other", color: "#64748b", bg: "#f1f5f9" },
];
const typeInfo = (t) => TYPES.find((x) => x.key === t) || TYPES[4];
const STATUSES = ["pending", "confirmed", "completed", "canceled"];
const REMINDERS = [
  { v: 0, l: "No reminder" },
  { v: 15, l: "15 minutes before" },
  { v: 30, l: "30 minutes before" },
  { v: 60, l: "1 hour before" },
  { v: 120, l: "2 hours before" },
  { v: 1440, l: "1 day before" },
];
const VIEWS = ["day", "week", "month", "agenda"];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const START_HOUR = 7;
const END_HOUR = 21;
const HOUR_H = 56;

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => { const x = startOfDay(d); x.setDate(x.getDate() - x.getDay()); return x; };
const startOfMonth = (d) => { const x = startOfDay(d); x.setDate(1); return x; };
const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const isToday = (d) => sameDay(d, new Date());
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const fmtDayLabel = (d) => d.toLocaleDateString([], { weekday: "short", day: "numeric" });
const fmtFull = (d) => d.toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const formatHour = (h) => { const am = h < 12; const hr = h % 12 === 0 ? 12 : h % 12; return `${hr} ${am ? "AM" : "PM"}`; };
const toLocalInput = (d) => {
  const x = new Date(d);
  const pad = (n) => String(n).padStart(2, "0");
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
};

// The CRM record an appointment is linked to (lead or contact), for display.
const crmLabelOf = (a, t) => {
  if (a.leadName) return `${a.leadName} (${t("calendar.lead")})`;
  if (a.contactName) return `${a.contactName} (${t("calendar.contact")})`;
  return "";
};

export default function CalendarPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const { t } = useTranslation();
  const typeLabel = (key) => t(`calendar.type.${typeInfo(key).key}`);
  const weekdayShort = (i) => t(`calendar.weekdayShort.${i}`);

  const [view, setView] = useState("week");
  const [anchor, setAnchor] = useState(() => new Date());
  const [items, setItems] = useState([]);
  const [stats, setStats] = useState(null);
  const [members, setMembers] = useState([]);
  const [properties, setProperties] = useState([]);

  const [modalOpen, setModalOpen] = useState(false);
  const [mode, setMode] = useState("view"); // 'view' | 'form'
  const [editing, setEditing] = useState(null); // appointment being viewed/edited
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState(null);
  const [activity, setActivity] = useState([]);
  const [mobileSearch, setMobileSearch] = useState("");
  const [mobileOnlyMine, setMobileOnlyMine] = useState(true);
  const [mobileShowCanceled, setMobileShowCanceled] = useState(false);

  // Desktop filters mirror the approved desktop Calendar layout while
  // continuing to operate on the real appointments returned by calendarApi.
  const [desktopSearch, setDesktopSearch] = useState("");
  const [desktopOnlyMine, setDesktopOnlyMine] = useState(true);
  const [desktopShowCanceled, setDesktopShowCanceled] = useState(false);
  const [desktopType, setDesktopType] = useState("all");

  // CRM picker state (type-ahead over leads + contacts).
  const [crmQuery, setCrmQuery] = useState("");
  const [crmResults, setCrmResults] = useState([]);
  const [crmOpen, setCrmOpen] = useState(false);
  const crmTimer = useRef(null);

  const range = useMemo(() => {
    if (view === "day") return { from: startOfDay(anchor), to: addDays(startOfDay(anchor), 1) };
    if (view === "month") { const from = startOfWeek(startOfMonth(anchor)); return { from, to: addDays(from, 42) }; }
    if (view === "agenda") { const from = startOfDay(anchor); return { from, to: addDays(from, 30) }; }
    const from = startOfWeek(anchor);
    return { from, to: addDays(from, 7) };
  }, [view, anchor]);

  const load = useCallback(async () => {
    try {
      const [appts, s] = await Promise.all([
        fetchAppointments(range.from.toISOString(), range.to.toISOString()),
        fetchAppointmentStats(range.from.toISOString(), range.to.toISOString()),
      ]);
      const list = (Array.isArray(appts) ? appts : appts?.data || []).map((a) => ({
        ...a, start: new Date(a.startAt), end: new Date(a.endAt),
      }));
      setItems(list);
      setStats(s || null);
    } catch (e) {
      console.error(e);
      setItems([]);
    }
  }, [range]);

  useEffect(() => { load(); }, [load]);

  // Load shared Calendar data once. Properties belong to the Real Estate
  // workspace, so never call its protected API unless this account actually
  // has that workspace entitlement. This keeps Calendar usable for Sales and
  // the other CRM workspaces without generating an expected 403.
  useEffect(() => {
    let alive = true;

    (async () => {
      try {
        const m = await fetchTeamMembers();
        if (alive) setMembers(Array.isArray(m) ? m : m?.data || []);
      } catch {
        if (alive) setMembers([]);
      }

      try {
        const access = await workspaceApi.getAccess();
        const realEstate = Array.isArray(access?.workspaces)
          ? access.workspaces.find((w) => w?.id === "real-estate")
          : null;

        if (!realEstate?.entitled && !realEstate?.accessible) {
          if (alive) setProperties([]);
          return;
        }

        const p = await fetchProperties();
        if (alive) setProperties(Array.isArray(p) ? p : p?.data || []);
      } catch {
        if (alive) setProperties([]);
      }
    })();

    return () => {
      alive = false;
    };
  }, []);

  // Debounced CRM search while the picker is open.
  useEffect(() => {
    if (!crmOpen) return;
    if (crmTimer.current) clearTimeout(crmTimer.current);
    crmTimer.current = setTimeout(async () => {
      try {
        const r = await searchCrm(crmQuery);
        setCrmResults(Array.isArray(r) ? r : r?.data || []);
      } catch { setCrmResults([]); }
    }, 250);
    return () => crmTimer.current && clearTimeout(crmTimer.current);
  }, [crmQuery, crmOpen]);

  const move = (dir) => {
    if (view === "day") setAnchor((d) => addDays(d, dir));
    else if (view === "week") setAnchor((d) => addDays(d, dir * 7));
    else if (view === "month") setAnchor((d) => { const x = new Date(d); x.setMonth(x.getMonth() + dir); return x; });
    else setAnchor((d) => addDays(d, dir * 30));
  };

  const rangeLabel = useMemo(() => {
    if (view === "day") return anchor.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    if (view === "month") return anchor.toLocaleDateString([], { month: "long", year: "numeric" });
    const s = startOfWeek(anchor); const e = addDays(s, 6);
    return `${s.toLocaleDateString([], { month: "short", day: "numeric" })} - ${e.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })}`;
  }, [view, anchor]);

  const blankForm = (preset = {}) => {
    const start = preset.at ? new Date(preset.at) : (() => { const x = new Date(anchor); x.setHours(9, 0, 0, 0); return x; })();
    const end = new Date(start); end.setHours(start.getHours() + 1);
    return {
      title: "", type: preset.type || "showing", status: "confirmed",
      startAt: toLocalInput(start), endAt: toLocalInput(end),
      location: "", attendeeName: "", attendeeEmail: "", notes: "",
      // Default the agent to the current user, per the client's spec.
      assignedTo: user?.id || "",
      leadId: "", contactId: "", propertyId: "",
      reminderMinutesBefore: 60,
    };
  };

  const openNew = (preset = {}) => {
    setEditing(null);
    setError("");
    setForm(blankForm(preset));
    setCrmQuery(""); setCrmResults([]); setCrmOpen(false);
    setMode("form");
    setModalOpen(true);
  };

  useEffect(() => {
    const client = location.state?.aestheticConsultation;
    if (!client?.id || !user?.id) return;
    openNew({type: "consultation"});
    setForm(f => ({...f, contactId: client.id, attendeeName: client.name || "", attendeeEmail: client.email || "", title: `Consultation - ${client.name || "Client"}`}));
    setCrmQuery(`${client.name || "Client"} (${t("calendar.contact")})`);
    navigate(location.pathname + location.search, {replace:true, state:null});
  }, [location.key, user?.id]);

  // Clicking an appointment opens the read-only detail view first.
  const openView = async (a) => {
    setEditing(a);
    setError("");
    setMode("view");
    setModalOpen(true);
    setActivity([]);
    try {
      const log = await fetchAppointmentActivity(a.id);
      setActivity(Array.isArray(log) ? log : log?.data || []);
    } catch {
      setActivity([]);
    }
  };

  const openEditFromView = () => {
    const a = editing;
    if (!a) return;
    setForm({
      title: a.title || "", type: a.type || "other", status: a.status || "pending",
      startAt: toLocalInput(a.start), endAt: toLocalInput(a.end),
      location: a.location || "", attendeeName: a.attendeeName || "",
      attendeeEmail: a.attendeeEmail || "", notes: a.notes || "",
      assignedTo: a.assignedTo || "",
      leadId: a.leadId || "", contactId: a.contactId || "",
      propertyId: a.propertyId || "",
      reminderMinutesBefore: a.reminderMinutesBefore ?? 60,
    });
    setCrmQuery(crmLabelOf(a, t)); setCrmResults([]); setCrmOpen(false);
    setError("");
    setMode("form");
  };

  const pickCrm = (r) => {
    setForm((f) => ({
      ...f,
      leadId: r.kind === "lead" ? r.id : "",
      contactId: r.kind === "contact" ? r.id : "",
      // Auto-fill the attendee so reminders have someone to reach.
      attendeeName: f.attendeeName || r.name || "",
      attendeeEmail: f.attendeeEmail || r.email || "",
    }));
    setCrmQuery(`${r.name} (${r.kind === "lead" ? t("calendar.lead") : t("calendar.contact")})`);
    setCrmOpen(false);
  };

  const clearCrm = () => {
    setForm((f) => ({ ...f, leadId: "", contactId: "" }));
    setCrmQuery(""); setCrmResults([]);
  };

  const save = async () => {
    if (!form.title.trim()) { setError(t("calendar.errTitleRequired")); return; }
    if (!form.startAt || !form.endAt) { setError(t("calendar.errTimesRequired")); return; }
    if (new Date(form.endAt) <= new Date(form.startAt)) { setError(t("calendar.errEndAfterStart")); return; }
    setSaving(true); setError("");
    const payload = {
      title: form.title.trim(), type: form.type, status: form.status,
      startAt: new Date(form.startAt).toISOString(), endAt: new Date(form.endAt).toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      location: form.location, attendeeName: form.attendeeName,
      attendeeEmail: form.attendeeEmail, notes: form.notes,
      assignedTo: form.assignedTo || null,
      leadId: form.leadId || null,
      contactId: form.contactId || null,
      propertyId: form.propertyId || null,
      reminderMinutesBefore: Number(form.reminderMinutesBefore) || 0,
    };
    try {
      if (editing) await updateAppointment(editing.id, payload);
      else await createAppointment(payload);
      setModalOpen(false);
      await load();
    } catch (e) {
      setError(e.message || t("calendar.errSave"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!confirm(t("calendar.confirmDelete"))) return;
    setSaving(true);
    try { await deleteAppointment(editing.id); setModalOpen(false); await load(); }
    catch (e) { setError(e.message || t("calendar.errDelete")); }
    finally { setSaving(false); }
  };

  // One-click open of the linked CRM record.
  const openLinkedRecord = () => {
    if (!editing) return;
    if (editing.leadId) navigate(`/dashboard/leads/${editing.leadId}`);
    else if (editing.contactId) navigate(`/dashboard/contacts`);
  };

  const upcoming = useMemo(() => {
    const now = new Date();
    return items.filter((a) => a.end >= now).sort((a, b) => a.start - b.start).slice(0, 5);
  }, [items]);

  const kpi = stats || { total: 0, confirmed: 0, pending: 0, completed: 0, canceled: 0 };
  const gridDays = view === "day" ? [startOfDay(anchor)] : Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(anchor), i));
  const hours = Array.from({ length: END_HOUR - START_HOUR }, (_, i) => START_HOUR + i);
  const monthCells = Array.from({ length: 42 }, (_, i) => addDays(startOfWeek(startOfMonth(anchor)), i));

  const eventStyle = (a) => {
    const startMin = a.start.getHours() * 60 + a.start.getMinutes();
    const endMin = a.end.getHours() * 60 + a.end.getMinutes();
    const top = Math.max(0, ((startMin - START_HOUR * 60) / 60) * HOUR_H);
    const height = Math.max(22, ((endMin - startMin) / 60) * HOUR_H);
    const info = typeInfo(a.type);
    return { top, height, background: info.bg, borderLeftColor: info.color };
  };

  const agendaGroups = useMemo(() => {
    const map = {};
    items.slice().sort((a, b) => a.start - b.start).forEach((a) => {
      const key = startOfDay(a.start).toDateString();
      (map[key] = map[key] || []).push(a);
    });
    return Object.entries(map);
  }, [items]);

  // Always let the current user assign to themselves, even if the team-members
  // list does not include them (e.g. an owner tracked outside team_members).
  const agentOptions = useMemo(() => {
    const list = [...members];
    if (user?.id && !list.some((m) => m.id === user.id)) {
      list.unshift({ id: user.id, name: user.name || user.email || t("calendar.me") });
    }
    return list;
  }, [members, user]);

  const memberName = (id) => {
    const m = agentOptions.find((x) => x.id === id);
    return m ? m.name : null;
  };

  const mobileToday = useMemo(() => {
    const today = new Date();
    return items
      .filter((a) => sameDay(a.start, today))
      .filter((a) => mobileShowCanceled || a.status !== "canceled")
      .filter((a) => {
        if (!mobileOnlyMine || !user?.id) return true;
        return !a.assignedTo || a.assignedTo === user.id;
      })
      .filter((a) => {
        const q = mobileSearch.trim().toLowerCase();
        if (!q) return true;
        return [a.title, a.attendeeName, a.location, typeLabel(a.type)]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .sort((a, b) => a.start - b.start);
  }, [items, mobileSearch, mobileOnlyMine, mobileShowCanceled, user?.id]);

  const mobileHours = useMemo(() => {
    const ms = mobileToday.reduce((sum, a) => sum + Math.max(0, a.end - a.start), 0);
    return Math.round((ms / 3600000) * 10) / 10;
  }, [mobileToday]);

  const mobileMeetingCount = mobileToday.filter((a) =>
    ["meeting", "consultation", "showing"].includes(a.type),
  ).length;

  const mobileFollowUps = mobileToday.filter((a) => a.type === "call").length;

  const mobilePeriodInsight = useMemo(() => {
    if (!items.length) return { label: t("calendar.mobile.noPattern"), pct: 0 };
    const buckets = { morning: 0, afternoon: 0, evening: 0 };
    items.forEach((a) => {
      const h = a.start.getHours();
      if (h < 12) buckets.morning += 1;
      else if (h < 17) buckets.afternoon += 1;
      else buckets.evening += 1;
    });
    const [key, count] = Object.entries(buckets).sort((a, b) => b[1] - a[1])[0];
    return {
      label:
        key === "morning"
          ? t("calendar.mobile.morning")
          : key === "afternoon"
            ? t("calendar.mobile.afternoon")
            : t("calendar.mobile.evening"),
      pct: Math.round((count / Math.max(1, items.length)) * 100),
    };
  }, [items, t]);

  const mobileBusiestDay = useMemo(() => {
    if (!items.length) return t("calendar.mobile.noBusyDay");
    const counts = Array(7).fill(0);
    items.forEach((a) => { counts[a.start.getDay()] += 1; });
    const maxIndex = counts.indexOf(Math.max(...counts));
    return new Date(2026, 0, 4 + maxIndex).toLocaleDateString([], { weekday: "long" });
  }, [items, t]);

  const mobileGapCount = useMemo(() => {
    const day = mobileToday.slice().sort((a, b) => a.start - b.start);
    if (day.length < 2) return 0;
    let gaps = 0;
    for (let i = 0; i < day.length - 1; i += 1) {
      const gapMinutes = (day[i + 1].start - day[i].end) / 60000;
      if (gapMinutes >= 15) gaps += 1;
    }
    return gaps;
  }, [mobileToday]);

  const mobileUpcoming = useMemo(() => {
    const q = mobileSearch.trim().toLowerCase();
    return upcoming
      .filter((a) => mobileShowCanceled || a.status !== "canceled")
      .filter((a) => {
        if (!mobileOnlyMine || !user?.id) return true;
        return !a.assignedTo || a.assignedTo === user.id;
      })
      .filter((a) => {
        if (!q) return true;
        return [a.title, a.attendeeName, a.location, typeLabel(a.type)]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      })
      .slice(0, 4);
  }, [upcoming, mobileSearch, mobileOnlyMine, mobileShowCanceled, user?.id]);


  const desktopItems = useMemo(() => {
    const q = desktopSearch.trim().toLowerCase();
    return items.filter((a) => {
      if (desktopType !== "all" && a.type !== desktopType) return false;
      if (!desktopShowCanceled && a.status === "canceled") return false;
      if (desktopOnlyMine && user?.id && a.assignedTo && a.assignedTo !== user.id) return false;
      if (!q) return true;
      return [
        a.title,
        a.attendeeName,
        a.attendeeEmail,
        a.location,
        a.leadName,
        a.contactName,
        typeLabel(a.type),
      ]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [
    items,
    desktopType,
    desktopShowCanceled,
    desktopOnlyMine,
    desktopSearch,
    user?.id,
    t,
  ]);

  const desktopUpcoming = useMemo(() => {
    const now = new Date();
    return desktopItems
      .filter((a) => a.end >= now)
      .sort((a, b) => a.start - b.start)
      .slice(0, 3);
  }, [desktopItems]);

  const desktopInsights = useMemo(() => {
    const now = new Date();
    const future = desktopItems.filter((a) => a.end >= now);
    const pending = future.filter((a) => a.status === "pending");
    const followUps = future.filter((a) => a.type === "call");

    // Use only real loaded calendar data. "Needs confirmation" maps to pending
    // appointments; follow-up recommendations map to real follow-up calls.
    const noResponse = future.filter(
      (a) =>
        a.status === "pending" &&
        Boolean(a.attendeeName || a.attendeeEmail || a.leadName || a.contactName),
    );

    const hourBuckets = new Map();
    future.forEach((a) => {
      const key = `${a.start.getDay()}-${a.start.getHours()}`;
      hourBuckets.set(key, (hourBuckets.get(key) || 0) + 1);
    });
    const busiest = [...hourBuckets.entries()].sort((a, b) => b[1] - a[1])[0];

    return [
      pending.length
        ? {
            tone: "purple",
            icon: <CalendarCheck2 size={15} />,
            title: t("calendar.desktop.needsConfirmation", { count: pending.length }),
            sub: t("calendar.desktop.sendReminders"),
          }
        : null,
      noResponse.length
        ? {
            tone: "blue",
            icon: <MessageCircle size={15} />,
            title: t("calendar.desktop.awaitingResponse", { count: noResponse.length }),
            sub: t("calendar.desktop.followUpRecommended"),
          }
        : null,
      busiest && busiest[1] > 1
        ? {
            tone: "green",
            icon: <Clock3 size={15} />,
            title: t("calendar.desktop.busyTimeSlot"),
            sub: t("calendar.desktop.highDemandTime"),
          }
        : null,
      followUps.length
        ? {
            tone: "orange",
            icon: <Phone size={15} />,
            title: t("calendar.desktop.followUpsScheduled", { count: followUps.length }),
            sub: t("calendar.desktop.openFollowUps"),
          }
        : null,
    ].filter(Boolean);
  }, [desktopItems, t]);

  const desktopMonthCells = monthCells;
  const desktopNow = new Date();

  return (
    <div className="cal-page cal-reference-v2">
      <section className="cal-mobile-shell">
        <div className="cal-mobile-top">
          <div className="cal-mobile-title">
            <h1>{t("calendar.title")}</h1>
            <p>{t("calendar.subtitle")}</p>
          </div>

        </div>

        <div className="cal-mobile-primary-actions">
          <button type="button" className="cal-mobile-action is-ai" onClick={() => navigate("/dashboard/ai-cortexa")}>
            <Sparkles />
            <span>AI Assistant</span>
          </button>
          <button type="button" className="cal-mobile-action">
            <Settings />
            <span>Calendar Settings</span>
          </button>
        </div>

        <section className="cal-mobile-section">
          <h2>CALENDAR OVERVIEW</h2>
          <div className="cal-mobile-kpis">
            {[
              { cls: "blue", icon: <CalendarDays />, value: kpi.total, label: t("calendar.kpiTotal"), sub: "" },
              { cls: "green", icon: <CheckCircle2 />, value: kpi.confirmed, label: t("calendar.status.confirmed"), sub: "" },
              { cls: "orange", icon: <Clock3 />, value: kpi.pending, label: t("calendar.status.pending"), sub: "" },
              { cls: "blue", icon: <CalendarCheck2 />, value: kpi.completed, label: t("calendar.status.completed"), sub: "" },
              { cls: "red", icon: <XCircle />, value: kpi.canceled, label: t("calendar.status.canceled"), sub: "" },
            ].map((card) => (
              <div key={card.label} className={`cal-mobile-kpi ${card.cls}`}>
                <div className="cal-mobile-kpi-icon">{card.icon}</div>
                <div className="cal-mobile-kpi-copy">
                  <strong>{card.value}</strong>
                  <span>{card.label}</span>
                  {card.sub ? <small>{card.sub}</small> : null}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="cal-mobile-section">
          <h2>CALENDAR CONTROLS</h2>

          <button type="button" className="cal-mobile-control blue" onClick={() => setAnchor(new Date())}>
            <CalendarDays />
            <strong>{t("calendar.today").toUpperCase()}</strong>
            <ChevronRight />
          </button>

          <button type="button" className="cal-mobile-control green">
            <CalendarRange />
            <strong>{rangeLabel.toUpperCase()}</strong>
            <ChevronRight />
          </button>

          <div className="cal-mobile-prev-next">
            <button type="button" onClick={() => move(-1)}>
              <ChevronLeft />
              <span>PREVIOUS</span>
            </button>
            <button type="button" onClick={() => move(1)}>
              <span>NEXT</span>
              <ChevronRight />
            </button>
          </div>

          <button type="button" className="cal-mobile-new" onClick={() => openNew()}>
            <Plus />
            <span>{t("calendar.newAppointment").toUpperCase()}</span>
          </button>

          <div className="cal-mobile-view-list">
            {[
              ["day", <CalendarDays key="d" />, "blue"],
              ["week", <CalendarRange key="w" />, "green"],
              ["month", <CalendarDays key="m" />, "orange"],
              ["agenda", <List key="a" />, "red"],
            ].map(([v, icon, cls]) => (
              <button key={v} type="button" className={cls} onClick={() => setView(v)}>
                {icon}
                <strong>{t(`calendar.view.${v}`).toUpperCase()}</strong>
                <ChevronRight />
              </button>
            ))}
          </div>

          <div className="cal-mobile-filter-row">
            <button type="button">
              <Filter />
              <span>ALL TYPES</span>
              <ChevronRight />
            </button>
            <button
              type="button"
              className={mobileOnlyMine ? "active" : ""}
              onClick={() => setMobileOnlyMine((v) => !v)}
            >
              <span className="cal-mobile-check">{mobileOnlyMine ? "✓" : ""}</span>
              <span>MY APPOINTMENTS</span>
            </button>
            <button
              type="button"
              className={mobileShowCanceled ? "active" : ""}
              onClick={() => setMobileShowCanceled((v) => !v)}
            >
              <span className="cal-mobile-check">{mobileShowCanceled ? "✓" : ""}</span>
              <span>SHOW CANCELED</span>
            </button>
          </div>

          <div className="cal-mobile-search-row">
            <label>
              <Search />
              <input
                value={mobileSearch}
                onChange={(e) => setMobileSearch(e.target.value)}
                placeholder="Search appointments..."
              />
            </label>
            <button type="button">
              <SlidersHorizontal />
              <span>FILTERS</span>
            </button>
          </div>
        </section>

        <section className="cal-mobile-section">
          <h2>CALENDAR SCHEDULE</h2>

          <div className="cal-mobile-schedule">
            <div className="cal-mobile-schedule-head">
              <CalendarDays />
              <button type="button" onClick={() => move(-1)}><ChevronLeft /></button>
              <div>
                <strong>{anchor.toLocaleDateString([], { weekday: "long" }).toUpperCase()}</strong>
                <span>{anchor.toLocaleDateString([], { month: "long", day: "numeric", year: "numeric" }).toUpperCase()}</span>
              </div>
              <button type="button" onClick={() => move(1)}><ChevronRight /></button>
            </div>

            <div className="cal-mobile-timeline">
              {mobileToday.length === 0 ? (
                <div className="cal-mobile-empty">{t("calendar.nothingUpcoming")}</div>
              ) : (
                mobileToday.slice(0, 6).map((a) => {
                  const info = typeInfo(a.type);
                  return (
                    <button
                      type="button"
                      key={a.id}
                      className="cal-mobile-event-row"
                      onClick={() => openView(a)}
                      style={{ "--event-color": info.color }}
                    >
                      <time>{fmtTime(a.start)}</time>
                      <span className="cal-mobile-event-dot" />
                      <div className="cal-mobile-event-card">
                        <strong>{a.title}</strong>
                        <small>{fmtTime(a.start)} - {fmtTime(a.end)}</small>
                        <span>
                          <UserRound />
                          {a.attendeeName || typeLabel(a.type)}
                          {a.location ? <><i /><MapPin />{a.location}</> : null}
                        </span>
                      </div>
                      <em className={`s-${a.status}`}>{t(`calendar.status.${a.status}`)}</em>
                    </button>
                  );
                })
              )}
            </div>

            <button type="button" className="cal-mobile-view-full" onClick={() => setView("day")}>
              <CalendarDays />
              <span>View Full Calendar</span>
              <ChevronRight />
            </button>
          </div>

          <div className="cal-mobile-summary-strip">
            <div><CalendarDays /><strong>{mobileToday.length}</strong><span><span>Appointments</span><br />Today</span></div>
            <div><Users /><strong>{mobileMeetingCount}</strong><span><span>Meetings</span><br />Today</span></div>
            <div><Timer /><strong>{mobileHours}</strong><span><span>Hours Scheduled</span><br />Today</span></div>
            <div><CheckCircle2 /><strong>{mobileFollowUps}</strong><span><span>Tasks Due</span><br />Today</span></div>
          </div>
        </section>

        <section className="cal-mobile-section">
          <h2>AI CALENDAR INSIGHTS</h2>
          <div className="cal-mobile-insights">
            <button type="button" className="green">
              <div className="cal-mobile-insight-icon"><Sparkles /></div>
              <div><strong>You’re Most Productive in the {mobilePeriodInsight.label}</strong><span>{mobilePeriodInsight.pct}% of your loaded meetings fall in this time period.</span></div>
              <ChevronRight />
            </button>
            <button type="button" className="purple">
              <div className="cal-mobile-insight-icon"><Users /></div>
              <div><strong>Meeting Load: {mobileBusiestDay}</strong><span>This is your busiest day in the loaded calendar range.</span></div>
              <ChevronRight />
            </button>
            <button type="button" className="orange">
              <div className="cal-mobile-insight-icon"><Clock3 /></div>
              <div><strong>{mobileGapCount} Gaps Available</strong><span>Open gaps of at least 15 minutes between today’s appointments.</span></div>
              <ChevronRight />
            </button>
            <button type="button" className="cyan">
              <div className="cal-mobile-insight-icon"><CalendarCheck2 /></div>
              <div><strong>{mobileFollowUps} Follow Ups Due</strong><span>Follow-up calls scheduled for today.</span></div>
              <ChevronRight />
            </button>
            <button type="button" className="pink">
              <div className="cal-mobile-insight-icon"><Bot /></div>
              <div><strong>AI Recommendation</strong><span>{mobileToday.length > 3 ? "Keep buffer time between appointments to reduce back-to-back load." : "Your day has room for focused follow-up and preparation time."}</span></div>
              <ChevronRight />
            </button>
          </div>

          <button type="button" className="cal-mobile-optimize">
            <Sparkles />
            <span>Optimize My Day</span>
          </button>
        </section>

        <section className="cal-mobile-section cal-mobile-upcoming-section">
          <h2>UPCOMING OVERVIEW</h2>
          <div className="cal-mobile-mini-calendar-card">
            <div className="cal-mobile-mini-title">
              <CalendarDays />
              <span>CALENDAR</span>
              <strong>{anchor.toLocaleDateString([], { month: "long", year: "numeric" }).toUpperCase()}</strong>
            </div>
            <div className="cal-mobile-mini-grid">
              {WEEKDAYS.map((w) => <div key={w} className="head">{w.toUpperCase()}</div>)}
              {monthCells.map((d, i) => {
                const dayEvents = items.filter((a) => sameDay(a.start, d));
                return (
                  <button
                    type="button"
                    key={i}
                    className={`${d.getMonth() === anchor.getMonth() ? "" : "muted"} ${isToday(d) ? "today" : ""}`}
                    onClick={() => { setAnchor(new Date(d)); setView("day"); }}
                  >
                    <span>{d.getDate()}</span>
                    {dayEvents.length > 0 ? <i style={{ background: typeInfo(dayEvents[0].type).color }} /> : null}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="cal-mobile-upcoming-card">
            <div className="cal-mobile-upcoming-head">
              <span><CalendarDays /> UPCOMING APPOINTMENTS</span>
              <button type="button" onClick={() => setView("agenda")}>View All <ChevronRight /></button>
            </div>
            {mobileUpcoming.length === 0 ? (
              <div className="cal-mobile-empty">{t("calendar.nothingUpcoming")}</div>
            ) : (
              mobileUpcoming.map((a) => (
                <button
                  type="button"
                  key={a.id}
                  className="cal-mobile-upcoming-row"
                  onClick={() => openView(a)}
                  style={{ "--event-color": typeInfo(a.type).color }}
                >
                  <div className="cal-mobile-upcoming-icon"><Users /></div>
                  <div>
                    <strong>{a.title}</strong>
                    <span>{sameDay(a.start, new Date()) ? "Today" : a.start.toLocaleDateString([], { month: "short", day: "numeric" })} · {fmtTime(a.start)} - {fmtTime(a.end)}</span>
                  </div>
                  <em className={`s-${a.status}`}>{t(`calendar.status.${a.status}`)}</em>
                  <ChevronRight />
                </button>
              ))
            )}
          </div>

          <button type="button" className="cal-mobile-create-bottom" onClick={() => openNew()}>
            <Plus />
            <div>
              <strong>CREATE NEW APPOINTMENT</strong>
              <span>Quickly add a new event to your calendar.</span>
            </div>
            <ChevronRight />
          </button>
        </section>
      </section>

      <div className="cal-desktop-layout cal-desktop-reference">
        <div className="cal-desktop-topline">
          <div className="cal-header">
            <h1>{t("calendar.title")}</h1>
            <p className="cal-sub">{t("calendar.subtitle")}</p>
          </div>

          <div className="cal-desktop-head-actions">
            <button
              type="button"
              className="cal-btn cal-ai-btn"
              onClick={() => navigate("/dashboard/ai-cortexa")}
            >
              <Sparkles size={16} />
              {t("calendar.desktop.aiAssistant")}
            </button>
            <button type="button" className="cal-btn">
              <Settings size={16} />
              {t("calendar.desktop.settings")}
            </button>
            <button className="cal-btn cal-btn-primary cal-new-appointment" onClick={() => openNew()}>
              <Plus size={16} />
              {t("calendar.newAppointment")}
              <ChevronDown size={15} className="cal-new-chevron" />
            </button>
          </div>
        </div>

        <div className="cal-desktop-content-grid">
          <main className="cal-desktop-main">
        <div className="cal-desktop-navrow">
          <div className="cal-desktop-navleft">
            <button className="cal-btn" onClick={() => setAnchor(new Date())}>
              {t("calendar.today")}
            </button>
            <button className="cal-btn cal-square-btn" onClick={() => move(-1)}>
              <ChevronLeft size={16} />
            </button>
            <button className="cal-btn cal-square-btn" onClick={() => move(1)}>
              <ChevronRight size={16} />
            </button>
            <div className="cal-range">
              {rangeLabel}
              <ChevronDown size={15} />
            </div>
          </div>

          <div className="cal-desktop-navright">
            <div className="cal-views">
              {VIEWS.map((v) => (
                <button
                  key={v}
                  className={view === v ? "active" : ""}
                  onClick={() => setView(v)}
                >
                  {t(`calendar.view.${v}`)}
                </button>
              ))}
            </div>


          </div>
        </div>

        <div className="cal-kpis cal-kpis-reference">
          {[
            {
              tone: "blue",
              icon: <CalendarDays size={21} />,
              value: kpi.total,
              label: t("calendar.kpiTotal"),
              sub: t("calendar.desktop.loadedRange"),
            },
            {
              tone: "green",
              icon: <CheckCircle2 size={21} />,
              value: kpi.confirmed,
              label: t("calendar.status.confirmed"),
              sub: t("calendar.desktop.confirmedInRange"),
            },
            {
              tone: "orange",
              icon: <Clock3 size={21} />,
              value: kpi.pending,
              label: t("calendar.status.pending"),
              sub: kpi.pending
                ? t("calendar.desktop.needsAttention")
                : t("calendar.desktop.nonePending"),
            },
            {
              tone: "blue",
              icon: <CalendarCheck2 size={21} />,
              value: kpi.completed,
              label: t("calendar.status.completed"),
              sub: t("calendar.desktop.completedInRange"),
            },
            {
              tone: "red",
              icon: <XCircle size={21} />,
              value: kpi.canceled,
              label: t("calendar.status.canceled"),
              sub: t("calendar.desktop.canceledInRange"),
            },
          ].map((card) => (
            <div key={card.label} className={`cal-kpi cal-kpi-${card.tone}`}>
              <div className="cal-kpi-icon">{card.icon}</div>
              <div className="cal-kpi-copy">
                <div className="n">{card.value}</div>
                <div className="l">{card.label}</div>
                <div className="s">{card.sub}</div>
              </div>
            </div>
          ))}
        </div>


            <div className="cal-desktop-filterbar">
              <div className="cal-filter-left">
                <label className="cal-type-select">
                  <select value={desktopType} onChange={(e) => setDesktopType(e.target.value)}>
                    <option value="all">{t("calendar.desktop.allTypes")}</option>
                    {TYPES.map((ty) => (
                      <option key={ty.key} value={ty.key}>
                        {typeLabel(ty.key)}
                      </option>
                    ))}
                  </select>
                  <ChevronDown size={14} />
                </label>

                <label className="cal-check-control">
                  <input
                    type="checkbox"
                    checked={desktopOnlyMine}
                    onChange={(e) => setDesktopOnlyMine(e.target.checked)}
                  />
                  <span>{t("calendar.desktop.myAppointments")}</span>
                </label>

                <label className="cal-check-control">
                  <input
                    type="checkbox"
                    checked={desktopShowCanceled}
                    onChange={(e) => setDesktopShowCanceled(e.target.checked)}
                  />
                  <span>{t("calendar.desktop.showCanceled")}</span>
                </label>
              </div>

              <div className="cal-filter-right">
                <label className="cal-searchbox">
                  <input
                    value={desktopSearch}
                    onChange={(e) => setDesktopSearch(e.target.value)}
                    placeholder={t("calendar.desktop.searchPlaceholder")}
                  />
                  <Search size={16} />
                </label>
                <button className="cal-btn">
                  <Filter size={15} />
                  {t("calendar.desktop.filters")}
                </button>
                <button className="cal-btn cal-square-btn" aria-label={t("calendar.desktop.more")}>
                  <MoreHorizontal size={17} />
                </button>
              </div>
            </div>

            <div className="cal-calendar-stage">
              {view === "agenda" ? (
                <div className="cal-agenda">
                  {agendaGroups.length === 0 && (
                    <div className="cal-empty">{t("calendar.emptyRange")}</div>
                  )}
                  {agendaGroups.map(([key]) => {
                    const evs = desktopItems
                      .filter((a) => startOfDay(a.start).toDateString() === key)
                      .sort((a, b) => a.start - b.start);
                    if (!evs.length) return null;
                    return (
                      <div key={key} className="cal-agenda-day">
                        <h4>
                          {new Date(key).toLocaleDateString([], {
                            weekday: "long",
                            month: "long",
                            day: "numeric",
                          })}
                        </h4>
                        {evs.map((a) => (
                          <div
                            key={a.id}
                            className="cal-agenda-item"
                            style={{ borderLeftColor: typeInfo(a.type).color }}
                            onClick={() => openView(a)}
                          >
                            <div className="time">
                              {fmtTime(a.start)} - {fmtTime(a.end)}
                            </div>
                            <div>
                              <strong>{a.title}</strong>
                              {a.attendeeName ? ` · ${a.attendeeName}` : ""}
                            </div>
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              ) : view === "month" ? (
                <div className="cal-month">
                  {WEEKDAYS.map((w, i) => (
                    <div key={w} className="mh">{weekdayShort(i)}</div>
                  ))}
                  {desktopMonthCells.map((d, i) => {
                    const dayEvents = desktopItems.filter((a) => sameDay(a.start, d));
                    return (
                      <div
                        key={i}
                        className={`cal-month-cell ${
                          d.getMonth() === anchor.getMonth() ? "" : "muted"
                        } ${isToday(d) ? "today" : ""}`}
                      >
                        <div className="dn">{d.getDate()}</div>
                        {dayEvents.slice(0, 3).map((a) => {
                          const info = typeInfo(a.type);
                          return (
                            <div
                              key={a.id}
                              className="cal-chip"
                              style={{
                                background: info.bg,
                                borderLeftColor: info.color,
                              }}
                              onClick={() => openView(a)}
                            >
                              {fmtTime(a.start)} {a.title}
                            </div>
                          );
                        })}
                        {dayEvents.length > 3 && (
                          <div
                            className="cal-chip"
                            style={{
                              background: "#f1f5f9",
                              borderLeftColor: "#94a3b8",
                            }}
                          >
                            {t("calendar.moreCount", { count: dayEvents.length - 3 })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="cal-grid-wrap cal-grid-reference">
                  <div className={`cal-grid ${view === "day" ? "day" : ""}`}>
                    <div className="cal-corner">
                      <span>{Intl.DateTimeFormat().resolvedOptions().timeZone}</span>
                    </div>
                    {gridDays.map((d, i) => (
                      <div
                        key={i}
                        className={`cal-daycol-head ${isToday(d) ? "today" : ""}`}
                      >
                        <strong>{weekdayShort(d.getDay())}</strong>
                        <span>{d.getDate()}</span>
                      </div>
                    ))}

                    <div className="cal-time-column">
                      {hours.map((h) => (
                        <div key={h} className="cal-hourlabel">
                          {formatHour(h)}
                        </div>
                      ))}
                    </div>

                    {gridDays.map((d, i) => (
                      <div key={i} className="cal-daycol">
                        {hours.map((h) => (
                          <div
                            key={h}
                            className="cal-hourcell"
                            onClick={() => {
                              const at = new Date(d);
                              at.setHours(h, 0, 0, 0);
                              openNew({ at });
                            }}
                          />
                        ))}

                        {isToday(d) && desktopNow.getHours() >= START_HOUR && desktopNow.getHours() < END_HOUR && (
                          <div
                            className="cal-now-line"
                            style={{
                              top:
                                ((desktopNow.getHours() * 60 +
                                  desktopNow.getMinutes() -
                                  START_HOUR * 60) /
                                  60) *
                                HOUR_H,
                            }}
                          >
                            <span>{fmtTime(desktopNow)}</span>
                          </div>
                        )}

                        {desktopItems
                          .filter((a) => sameDay(a.start, d))
                          .map((a) => {
                            const info = typeInfo(a.type);
                            return (
                              <button
                                type="button"
                                key={a.id}
                                className={`cal-event cal-event-${a.type}`}
                                style={{
                                  ...eventStyle(a),
                                  "--event-color": info.color,
                                  "--event-bg": info.bg,
                                }}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openView(a);
                                }}
                              >
                                <div className="cal-event-top">
                                  <strong>{fmtTime(a.start)}</strong>
                                  {a.status === "confirmed" && <CheckCircle2 size={12} />}
                                  {a.status === "pending" && <Clock3 size={12} />}
                                </div>
                                <div className="t">{a.title}</div>
                                {a.location && <div className="m">{a.location}</div>}
                                <div className="cal-event-person">
                                  <UserRound size={11} />
                                  {a.attendeeName ||
                                    a.assignedToName ||
                                    memberName(a.assignedTo) ||
                                    typeLabel(a.type)}
                                </div>
                              </button>
                            );
                          })}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="cal-legend cal-reference-legend">
                {TYPES.map((ty) => (
                  <span key={ty.key}>
                    <span className="dot" style={{ background: ty.color }} />
                    {typeLabel(ty.key)}
                  </span>
                ))}
              </div>
            </div>
          </main>

          <aside className="cal-desktop-sidebar">


            <section className="cal-side-card cal-mini-card">
              <div className="cal-mini-month-head">
                <button type="button" onClick={() => setAnchor((date) => new Date(date.getFullYear(), date.getMonth() + (-1), 1))}>
                  <ChevronLeft size={14} />
                </button>
                <strong>
                  {anchor.toLocaleDateString([], {
                    month: "long",
                    year: "numeric",
                  })}
                </strong>
                <button type="button" onClick={() => setAnchor((date) => new Date(date.getFullYear(), date.getMonth() + (1), 1))}>
                  <ChevronRight size={14} />
                </button>
              </div>
              <div className="cal-mini cal-mini-reference">
                {WEEKDAYS.map((w, i) => (
                  <div key={w} className="cell head">{weekdayShort(i)[0]}</div>
                ))}
                {desktopMonthCells.map((d, i) => {
                  const hasEvents = desktopItems.some((a) => sameDay(a.start, d));
                  return (
                    <button
                      type="button"
                      key={i}
                      className={`cell ${
                        d.getMonth() !== anchor.getMonth() ? "muted" : ""
                      } ${isToday(d) ? "today" : ""} ${hasEvents ? "has-events" : ""}`}
                      onClick={() => {
                        setAnchor(new Date(d));
                        setView("day");
                      }}
                    >
                      {d.getDate()}
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="cal-side-card cal-upcoming-card">
              <div className="cal-side-title">
                <span>
                  {t("calendar.desktop.upcomingCount", {
                    count: desktopUpcoming.length,
                  })}
                </span>
              </div>

              <div className="cal-side-upcoming">
                {desktopUpcoming.length ? (
                  desktopUpcoming.map((a) => (
                    <button
                      type="button"
                      key={a.id}
                      className="cal-side-upcoming-row"
                      onClick={() => openView(a)}
                    >
                      <span className="cal-side-upcoming-date">
                        {sameDay(a.start, new Date())
                          ? t("calendar.today")
                          : a.start.toLocaleDateString([], {
                              weekday: "short",
                              month: "short",
                              day: "numeric",
                            })}
                        <small>{fmtTime(a.start)}</small>
                      </span>
                      <span className="cal-side-upcoming-title">{a.title}</span>
                      <span
                        className="cal-side-upcoming-dot"
                        style={{ background: typeInfo(a.type).color }}
                      />
                      <span className="cal-side-upcoming-person">
                        {a.attendeeName ||
                          a.assignedToName ||
                          memberName(a.assignedTo) ||
                          typeLabel(a.type)}
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="cal-side-empty">
                    {t("calendar.nothingUpcoming")}
                  </div>
                )}
              </div>

              <button type="button" className="cal-side-link" onClick={() => setView("agenda")}>
                {t("calendar.desktop.viewAllUpcoming")}
                <ChevronRight size={14} />
              </button>
            </section>

            <section className="cal-side-card cal-insights-card">
              <div className="cal-side-title">
                <span>
                  <Sparkles size={16} />
                  {t("calendar.desktop.aiInsights")}
                </span>
                <Sparkles size={14} />
              </div>

              <div className="cal-insight-list">
                {desktopInsights.length ? (
                  desktopInsights.map((insight, index) => (
                    <button
                      type="button"
                      key={`${insight.tone}-${index}`}
                      className={`cal-insight-row ${insight.tone}`}
                    >
                      <span className="cal-insight-icon">{insight.icon}</span>
                      <span>
                        <strong>{insight.title}</strong>
                        <small>{insight.sub}</small>
                      </span>
                    </button>
                  ))
                ) : (
                  <div className="cal-side-empty">
                    {t("calendar.desktop.noInsights")}
                  </div>
                )}
              </div>

              <button type="button" className="cal-side-link">
                {t("calendar.desktop.viewAllInsights")}
                <ChevronRight size={14} />
              </button>
            </section>

            <section className="cal-side-card cal-quick-create-card">
              <div className="cal-side-title">
                <span>{t("calendar.desktop.quickCreate")}</span>
              </div>
              <div className="cal-quick-create-grid">
                {[
                  ["showing", <MapPin size={16} />, "green"],
                  ["consultation", <Users size={16} />, "purple"],
                  ["call", <Phone size={16} />, "orange"],
                  ["meeting", <Users size={16} />, "blue"],
                ].map(([type, icon, tone]) => (
                  <button
                    key={type}
                    type="button"
                    className={tone}
                    onClick={() => openNew({ type })}
                  >
                    <span>{icon}</span>
                    <small>{typeLabel(type)}</small>
                  </button>
                ))}
                <button type="button" className="gray" onClick={() => openNew()}>
                  <span><Plus size={16} /></span>
                  <small>{t("calendar.desktop.custom")}</small>
                </button>
              </div>
            </section>
          </aside>
        </div>
      </div>

      {modalOpen && mode === "view" && editing && (
        <div className="cal-modal-overlay" onClick={(e) => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="cal-modal">
            <div className="cal-detail-head">
              <span className="cal-type-pill" style={{ background: typeInfo(editing.type).bg, color: typeInfo(editing.type).color }}>
                {typeLabel(editing.type)}
              </span>
              <span className={`cal-status-pill s-${editing.status}`}>{t(`calendar.status.${editing.status}`)}</span>
            </div>
            <h2>{editing.title}</h2>
            {error && <div className="cal-err">{error}</div>}

            <div className="cal-detail-rows">
              <div className="cal-detail-row"><span>{t("calendar.field.when")}</span><div>{fmtFull(editing.start)} – {fmtTime(editing.end)}</div></div>
              {editing.location && <div className="cal-detail-row"><span>{t("calendar.field.location")}</span><div>{editing.location}</div></div>}
              <div className="cal-detail-row"><span>{t("calendar.field.agent")}</span><div>{editing.assignedToName || memberName(editing.assignedTo) || t("calendar.unassigned")}</div></div>
              {(editing.leadName || editing.contactName) && (
                <div className="cal-detail-row">
                  <span>{editing.leadName ? t("calendar.lead") : t("calendar.contact")}</span>
                  <div>
                    <button className="cal-link-btn" onClick={openLinkedRecord}>
                      {editing.leadName || editing.contactName} ↗
                    </button>
                  </div>
                </div>
              )}
              {(editing.attendeeName || editing.attendeeEmail) && (
                <div className="cal-detail-row"><span>{t("calendar.field.attendee")}</span><div>{editing.attendeeName}{editing.attendeeEmail ? ` · ${editing.attendeeEmail}` : ""}</div></div>
              )}
              {editing.propertyTitle && <div className="cal-detail-row"><span>{t("calendar.field.property")}</span><div>{editing.propertyTitle}</div></div>}
              <div className="cal-detail-row"><span>{t("calendar.field.reminder")}</span><div>{t(`calendar.reminder.${(REMINDERS.find((r) => r.v === editing.reminderMinutesBefore) || { v: 0 }).v}`)}{editing.reminderSentAt ? t("calendar.reminderSentSuffix") : ""}</div></div>
              {editing.notes && <div className="cal-detail-row"><span>{t("calendar.field.notes")}</span><div style={{ whiteSpace: "pre-wrap" }}>{editing.notes}</div></div>}
            </div>

            <div className="cal-activity">
              <h4>{t("calendar.activity")}</h4>
              {activity.length === 0 ? (
                <div className="cal-empty">{t("calendar.noActivity")}</div>
              ) : (
                <div className="cal-activity-list">
                  {activity.map((ev) => (
                    <div key={ev.id} className="cal-activity-item">
                      <span className="dot" />
                      <div>
                        <div className="a"><strong>{ev.actorName}</strong> {ACTION_VERB[ev.action] ? t(`calendar.actionVerb.${ev.action}`) : ev.action}{ev.detail ? ` · ${ev.detail}` : ""}</div>
                        <div className="ts">{new Date(ev.createdAt).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="cal-modal-actions">
              <div>
                <button className="cal-btn" style={{ color: "#dc2626" }} onClick={remove} disabled={saving}>{t("calendar.delete")}</button>
              </div>
              <div className="right">
                {(editing.leadId || editing.contactId) && (
                  <button className="cal-btn" onClick={openLinkedRecord}>{t("calendar.openContact")}</button>
                )}
                <button className="cal-btn" onClick={() => setModalOpen(false)}>{t("calendar.close")}</button>
                <button className="cal-btn cal-btn-primary" onClick={openEditFromView}>{t("calendar.edit")}</button>
              </div>
            </div>
          </div>
        </div>
      )}

      {modalOpen && mode === "form" && form && createPortal(
        <div className="cal-modal-overlay cal-appointment-overlay" onClick={(e) => { if (e.target === e.currentTarget) setModalOpen(false); }}>
          <div className="cal-modal cal-appointment-form" role="dialog" aria-modal="true" aria-labelledby="cal-appointment-title">
            <div className="cal-form-heading"><span className="cal-form-icon"><CalendarDays size={24} /></span><h2 id="cal-appointment-title">{editing ? t("calendar.editAppointment") : t("calendar.newAppointment")}</h2><button type="button" className="cal-form-close" aria-label={t("calendar.close")} onClick={() => setModalOpen(false)} disabled={saving}><X size={20} /></button></div>
            {error && <div className="cal-err">{error}</div>}
            <div className="cal-form-columns"><section className="cal-form-schedule"><h3>{t("calendar.formSchedule", { defaultValue: "Schedule" })}</h3><div className="cal-field">
              <label>{t("calendar.field.title")}</label>
              <input autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t("calendar.placeholderTitle")} />
            </div>
            <div className="cal-row2">
              <div className="cal-field">
                <label>{t("calendar.field.meetingType")}</label>
                <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {TYPES.map((ty) => <option key={ty.key} value={ty.key}>{typeLabel(ty.key)}</option>)}
                </select>
              </div>
              <div className="cal-field">
                <label>{t("calendar.field.status")}</label>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {STATUSES.map((s) => <option key={s} value={s}>{t(`calendar.status.${s}`)}</option>)}
                </select>
              </div>
            </div>
            <div className="cal-row2">
              <div className="cal-field">
                <label>{t("calendar.field.start")}</label>
                <input type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
              </div>
              <div className="cal-field">
                <label>{t("calendar.field.end")}</label>
                <input type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
              </div>
            </div>

            <div className="cal-row2">
              <div className="cal-field">
                <label>{t("calendar.field.assignedAgent")}</label>
                <select value={form.assignedTo || ""} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                  <option value="">{t("calendar.unassigned")}</option>
                  {agentOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.id === user?.id ? ` (${t("calendar.me")})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cal-field">
                <label>{t("calendar.field.reminder")}</label>
                <select value={form.reminderMinutesBefore} onChange={(e) => setForm({ ...form, reminderMinutesBefore: Number(e.target.value) })}>
                  {REMINDERS.map((r) => <option key={r.v} value={r.v}>{t(`calendar.reminder.${r.v}`)}</option>)}
                </select>
              </div>
            </div>

            </section><section className="cal-form-attendees"><h3>{t("calendar.formAttendees", { defaultValue: "Attendees & location" })}</h3><div className="cal-field cal-crm">
              <label>{t("calendar.field.contactLead")}</label>
              <div className="cal-crm-input cal-form-search"><Search size={17} aria-hidden="true" />
                <input
                  value={crmQuery}
                  placeholder={t("calendar.placeholderCrm")}
                  onChange={(e) => { setCrmQuery(e.target.value); setCrmOpen(true); if (form.leadId || form.contactId) setForm((f) => ({ ...f, leadId: "", contactId: "" })); }}
                  onFocus={() => setCrmOpen(true)}
                  onBlur={() => setTimeout(() => setCrmOpen(false), 150)}
                />
                {(form.leadId || form.contactId) && (
                  <button type="button" className="cal-crm-clear" onClick={clearCrm} title={t("calendar.unlink")}>×</button>
                )}
                {crmOpen && crmResults.length > 0 && (
                  <div className="cal-crm-results">
                    {crmResults.map((r) => (
                      <div key={`${r.kind}-${r.id}`} className="cal-crm-item" onClick={() => pickCrm(r)}>
                        <strong>{r.name}</strong>
                        <span className="k">{r.kind === "lead" ? t("calendar.lead") : t("calendar.contact")}</span>
                        {r.email && <span className="e">{r.email}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="cal-row2">
              <div className="cal-field">
                <label>{t("calendar.field.attendeeName")}</label>
                <input value={form.attendeeName} onChange={(e) => setForm({ ...form, attendeeName: e.target.value })} />
              </div>
              <div className="cal-field">
                <label>{t("calendar.field.attendeeEmail")}</label>
                <input value={form.attendeeEmail} onChange={(e) => setForm({ ...form, attendeeEmail: e.target.value })} />
              </div>
            </div>
            <div className="cal-field">
              <label>{t("calendar.field.propertyOptional")}</label>
              <select value={form.propertyId || ""} onChange={(e) => setForm({ ...form, propertyId: e.target.value })}>
                <option value="">{t("calendar.noProperty")}</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>{p.title || p.address || t("calendar.untitledProperty")}</option>
                ))}
              </select>
            </div>

            <div className="cal-field">
              <label>{t("calendar.field.location")}</label>
              <input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder={t("calendar.placeholderLocation")} />
            </div>
            <div className="cal-field">
              <label>{t("calendar.field.notes")}</label>
              <textarea rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>
</section></div>
            <div className="cal-modal-actions">
              <div>
                {editing && <button className="cal-btn" style={{ color: "#dc2626" }} onClick={remove} disabled={saving}>{t("calendar.delete")}</button>}
              </div>
              <div className="right">
                <button className="cal-btn" onClick={() => (editing ? setMode("view") : setModalOpen(false))} disabled={saving}>{t("calendar.cancel")}</button>
                <button className="cal-btn cal-btn-primary" onClick={save} disabled={saving}>
                  {saving ? t("calendar.saving") : editing ? t("calendar.save") : t("calendar.createAppointment", { defaultValue: "Create Appointment" })}
                </button>
              </div>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
