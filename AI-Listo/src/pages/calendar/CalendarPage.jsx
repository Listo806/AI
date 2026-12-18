import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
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
  SlidersHorizontal,
  ChevronDown, X
} from "lucide-react";
import "./CalendarPage.css";
import "./CalendarReference.css";
import { HOUR_HEIGHT, hourWindow, dayCards, compactRangeLabel } from "./calendarDesktopLayout.mjs";
import { useAuth } from "../../context/AuthContext";
import workspaceApi from "../../api/workspaceApi";
import {
  fetchCalendarContext,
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
const DESKTOP_COLORS = {showing:"#0ba34c",consultation:"#8525ec",call:"#e98a05",meeting:"#064bfa",other:"#6b7a97"};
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

const HOUR_PRESETS = [[8, 17], [7, 21], [0, 24]];
// Small labels for the new desktop controls; don't overwrite the project's
// large locale JSON files just to add a few Calendar-only strings.
const DESKTOP_COPY = {
  en: { upcoming: "Upcoming appointments", viewAgenda: "View all appointments", list: "List", mine: "My appointments", allAppointments: "All appointments", moreOptions: "More options", optional: "optional", previous: "Previous", next: "Next", chooseDate: "Choose date", quickCreate: "Appointment type", hours: "Visible hours", business: "Business hours (8 AM–5 PM)", extended: "Extended hours (7 AM–9 PM)", full: "Full day (24 hours)", timeZone: "Time zone", reset: "Reset filters", allStatuses: "All statuses", loadError: "Could not load appointments.", retry: "Retry", loading: "Loading appointments…", moreHours: "Scroll to see additional hours" },
  es: { upcoming: "Próximas citas", viewAgenda: "Ver todas las citas", list: "Lista", mine: "Mis citas", allAppointments: "Todas las citas", moreOptions: "Más opciones", optional: "opcional", previous: "Anterior", next: "Siguiente", chooseDate: "Elegir fecha", quickCreate: "Tipo de cita", hours: "Horas visibles", business: "Horario laboral (8 a. m.–5 p. m.)", extended: "Horario extendido (7 a. m.–9 p. m.)", full: "Todo el día (24 horas)", timeZone: "Zona horaria", reset: "Restablecer filtros", allStatuses: "Todos los estados", loadError: "No se pudieron cargar las citas.", retry: "Reintentar", loading: "Cargando citas…", moreHours: "Desplázate para ver más horas" },
  pt: { upcoming: "Próximos compromissos", viewAgenda: "Ver todos os compromissos", list: "Lista", mine: "Meus compromissos", allAppointments: "Todos os compromissos", moreOptions: "Mais opções", optional: "opcional", previous: "Anterior", next: "Próximo", chooseDate: "Escolher data", quickCreate: "Tipo de compromisso", hours: "Horário visível", business: "Horário comercial (8h–17h)", extended: "Horário estendido (7h–21h)", full: "Dia inteiro (24 horas)", timeZone: "Fuso horário", reset: "Redefinir filtros", allStatuses: "Todos os status", loadError: "Não foi possível carregar os compromissos.", retry: "Tentar novamente", loading: "Carregando compromissos…", moreHours: "Role para ver mais horários" }
};

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const startOfWeek = (d) => { const x = startOfDay(d); x.setDate(x.getDate() - x.getDay()); return x; };
const startOfMonth = (d) => { const x = startOfDay(d); x.setDate(1); return x; };
const sameDay = (a, b) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const isToday = (d) => sameDay(d, new Date());
const fmtTime = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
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
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || undefined;
  const copy = DESKTOP_COPY[(locale || "en").split("-")[0]] || DESKTOP_COPY.en;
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
  const [showAdvancedAppointment, setShowAdvancedAppointment] = useState(false);
  const advancedAppointmentRef = useRef(null);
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
  const [desktopStatus, setDesktopStatus] = useState("all");
  const [desktopMenu, setDesktopMenu] = useState(null);
  const [hoursPreset, setHoursPreset] = useState(0);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [calendarLoadError, setCalendarLoadError] = useState("");
  const [calendarScope, setCalendarScope] = useState(null);
  const [scopeSwitching,setScopeSwitching] = useState(false);
  const scopeReady = calendarScope?.mode === "workspace" || calendarScope?.mode === "personal";
  const isPersonal = calendarScope?.mode === "personal";
  const scopeKey = isPersonal ? "personal" : calendarScope?.workspaceInstanceId || "";
  const [formScopeKey,setFormScopeKey] = useState("");
  const scopeText = ({
    en:{personal:"Personal admin calendar · only your own appointments",selection:"Choose a workspace",unavailable:"Calendar access is unavailable.",noPattern:"No pattern yet",noBusyDay:"No busy day yet",noCrm:"Private admin calendar: CRM links and team reminders are unavailable.",changed:"Calendar scope changed. Close this appointment and open it again.",outdated:"Calendar backend is outdated. Deploy the Calendar 403 fix and check VITE_API_BASE_URL."},
    es:{personal:"Calendario personal de administrador · solo tus citas",selection:"Elegir un espacio de trabajo",unavailable:"El acceso al calendario no está disponible.",noPattern:"Aún sin patrón",noBusyDay:"Aún sin día ocupado",noCrm:"Calendario privado: sin enlaces CRM ni recordatorios del equipo.",changed:"Cambió el calendario. Cierra y vuelve a abrir la cita.",outdated:"Actualiza el backend de Calendar y verifica VITE_API_BASE_URL."},
    pt:{personal:"Calendário pessoal do administrador · apenas seus compromissos",selection:"Escolher um espaço de trabalho",unavailable:"O acesso ao calendário não está disponível.",noPattern:"Sem padrão ainda",noBusyDay:"Sem dia ocupado ainda",noCrm:"Calendário privado: sem vínculos CRM nem lembretes da equipe.",changed:"O calendário mudou. Feche e reabra o compromisso.",outdated:"Atualize o backend do Calendar e verifique VITE_API_BASE_URL."}
  })[(locale || "en").split("-")[0]] || {personal:"Personal admin calendar · only your own appointments",selection:"Choose a workspace",unavailable:"Calendar access is unavailable.",noPattern:"No pattern yet",noBusyDay:"No busy day yet",noCrm:"Private admin calendar: CRM links and team reminders are unavailable.",changed:"Calendar scope changed. Close this appointment and open it again.",outdated:"Calendar backend is outdated. Deploy the Calendar 403 fix and check VITE_API_BASE_URL."};
  const loadGeneration = useRef(0);

  useEffect(() => {
    if (modalOpen && mode === "form" && showAdvancedAppointment) {
      advancedAppointmentRef.current?.scrollIntoView({ block: "nearest" });
    }
  }, [modalOpen, mode, showAdvancedAppointment]);

  useEffect(() => {
    if (!desktopMenu) return;
    const clickOutside = e => { if (!e.target.closest?.("[data-calendar-menu]")) setDesktopMenu(null); };
    const escape = e => { if (e.key === "Escape") setDesktopMenu(null); };
    document.addEventListener("pointerdown", clickOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", clickOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [desktopMenu]);
  const toggleDesktopMenu = name => setDesktopMenu(current => current === name ? null : name);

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
    const generation = ++loadGeneration.current;
    setCalendarLoading(true);
    setCalendarLoadError("");
    setItems([]);
    setStats(null);
    setMembers([]);
    try {
      // Resolve server-side access before making any calendar data requests.
      // A team-less platform admin and an unselected customer instance are
      // distinct cases, not permission to query another team's appointments.
      let scope;
      try { scope = await fetchCalendarContext(); }
      catch (e) {
        if (e?.status === 404) throw new Error(scopeText.outdated);
        throw e;
      }
      if (generation !== loadGeneration.current) return;
      if (!["workspace","personal","select_workspace","unavailable"].includes(scope?.mode)) throw new Error(scopeText.outdated);
      setCalendarScope(scope);
      if (scope.mode !== "workspace" && scope.mode !== "personal") return;
      // Do not conceal a failed stats or member request as zero/empty data.
      const named = (label, request) => request.catch(e => {
        throw new Error(label + ": " + (e?.serverMessage || e?.message || copy.loadError));
      });
      const [appts, statsResult, memberResult] = await Promise.all([
        named("Appointments", fetchAppointments(range.from.toISOString(), range.to.toISOString())),
        named("Stats", fetchAppointmentStats(range.from.toISOString(), range.to.toISOString())),
        named("Team members", fetchTeamMembers()),
      ]);
      if (generation !== loadGeneration.current) return;
      const list = (Array.isArray(appts) ? appts : appts?.data || []).map(a=>({...a,start:new Date(a.startAt),end:new Date(a.endAt)}));
      if (list.some(a => scope.mode === "personal" ? a.calendarScope !== "personal" : a.workspaceInstanceId !== scope.workspaceInstanceId)) throw new Error(scopeText.changed);
      setItems(list);
      setStats(statsResult || null);
      setMembers(Array.isArray(memberResult) ? memberResult : memberResult?.data || []);
    } catch(e) {
      if (generation !== loadGeneration.current) return;
      setCalendarScope(null);
      setItems([]);
      setStats(null);
      setCalendarLoadError(e?.serverMessage || e?.message || copy.loadError);
    } finally {
      if (generation === loadGeneration.current) setCalendarLoading(false);
    }
  }, [range, user?.id, scopeText.outdated, scopeText.changed, copy.loadError]);

  useEffect(() => { load(); return () => { ++loadGeneration.current; }; }, [load]);

  // The workspace switcher elsewhere in CRM dispatches this same event.
  useEffect(() => {
    const handleWorkspaceChange = () => { setModalOpen(false); setCalendarScope(null); load(); };
    window.addEventListener("cortexa:workspace-ai-changed", handleWorkspaceChange);
    return () => window.removeEventListener("cortexa:workspace-ai-changed", handleWorkspaceChange);
  }, [load]);

  const chooseWorkspace = async id => {
    if (!id || scopeSwitching || !calendarScope?.choices?.some(w=>w.workspaceInstanceId===id)) return;
    setScopeSwitching(true); setCalendarLoadError("");
    try { await workspaceApi.selectInstance(id); }
    catch(e) { setCalendarLoadError(e?.serverMessage || e?.message || scopeText.unavailable); }
    finally { setScopeSwitching(false); }
  };

  // Fetch supporting fields only after server confirms the exact context.
  // No Real Estate request at all for private internal Calendar.
  useEffect(() => {
    let alive = true;
    setProperties([]);
    if (!scopeReady || calendarScope?.mode!=="workspace" || calendarScope?.workspaceType!=="real-estate") return () => { alive=false; };
    (async () => {
      try {
        const p=await fetchProperties();
        if (alive) setProperties(Array.isArray(p)?p:p?.data||[]);
      } catch { if (alive) setProperties([]); }
    })();
    return () => { alive=false; };
  }, [scopeReady,scopeKey,calendarScope?.workspaceType,user?.id]);

  // Debounced CRM search while the picker is open.
  useEffect(() => {
    if (!crmOpen || !scopeReady || isPersonal) return;
    if (crmTimer.current) clearTimeout(crmTimer.current);
    crmTimer.current = setTimeout(async () => {
      try {
        const r = await searchCrm(crmQuery);
        setCrmResults(Array.isArray(r) ? r : r?.data || []);
      } catch { setCrmResults([]); }
    }, 250);
    return () => crmTimer.current && clearTimeout(crmTimer.current);
  }, [crmQuery, crmOpen, scopeReady, isPersonal]);

  const move = (dir) => {
    if (view === "day") setAnchor((d) => addDays(d, dir));
    else if (view === "week") setAnchor((d) => addDays(d, dir * 7));
    else if (view === "month") setAnchor((d) => { return new Date(d.getFullYear(), d.getMonth() + dir, 1); });
    else setAnchor((d) => addDays(d, dir * 30));
  };

  const rangeLabel = useMemo(() => {
    if (view === "day") return anchor.toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    if (view === "month") return anchor.toLocaleDateString(locale, { month: "long", year: "numeric" });
    const s = view === "agenda" ? startOfDay(anchor) : startOfWeek(anchor);
    return compactRangeLabel(s, addDays(s, view === "agenda" ? 29 : 6), locale);
  }, [view, anchor, locale]);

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
      reminderMinutesBefore: isPersonal ? 0 : 60,
    };
  };

  const openNew = (preset = {}) => {
    if (!scopeReady || calendarLoading) return;
    setFormScopeKey(scopeKey);
    setEditing(null);
    setError("");
    setForm(blankForm(preset));
    setShowAdvancedAppointment(false);
    setCrmQuery(""); setCrmResults([]); setCrmOpen(false);
    setMode("form");
    setModalOpen(true);
  };

  useEffect(() => {
    const client = location.state?.aestheticConsultation;
    if (!client?.id || !user?.id || !scopeReady || isPersonal || calendarLoading) return;
    openNew({type: "consultation"});
    setForm(f => ({...f, contactId: client.id, attendeeName: client.name || "", attendeeEmail: client.email || "", title: `Consultation - ${client.name || "Client"}`}));
    setCrmQuery(`${client.name || "Client"} (${t("calendar.contact")})`);
    navigate(location.pathname + location.search, {replace:true, state:null});
  }, [location.key, user?.id, scopeReady, isPersonal, calendarLoading]);

  // Clicking an appointment opens the read-only detail view first.
  const openView = async (a) => {
    if (!scopeReady || calendarLoading || (a.calendarScope === "personal" ? "personal" : a.workspaceInstanceId) !== scopeKey) return;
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
    if (!a || !scopeReady) return;
    setFormScopeKey(a.calendarScope === "personal" ? "personal" : a.workspaceInstanceId || scopeKey);
    setForm({
      title: a.title || "", type: a.type || "other", status: a.status || "pending",
      startAt: toLocalInput(a.start), endAt: toLocalInput(a.end),
      location: a.location || "", attendeeName: a.attendeeName || "",
      attendeeEmail: a.attendeeEmail || "", notes: a.notes || "",
      assignedTo: a.assignedTo || "",
      leadId: a.leadId || "", contactId: a.contactId || "",
      propertyId: a.propertyId || "",
      reminderMinutesBefore: isPersonal ? 0 : a.reminderMinutesBefore ?? 60,
    });
    setCrmQuery(crmLabelOf(a, t)); setCrmResults([]); setCrmOpen(false);
    setShowAdvancedAppointment(false);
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
    if (!scopeReady || calendarLoading || formScopeKey !== scopeKey) {setError(scopeText.changed);return;}
    if (!form.title.trim()) { setError(t("calendar.errTitleRequired")); return; }
    if (!form.startAt || !form.endAt) { setError(t("calendar.errTimesRequired")); return; }
    if (new Date(form.endAt) <= new Date(form.startAt)) { setError(t("calendar.errEndAfterStart")); return; }
    setSaving(true); setError("");
    const payload = {
      calendarScope: isPersonal ? "personal" : "workspace",
      workspaceInstanceId: isPersonal ? null : calendarScope.workspaceInstanceId,
      title: form.title.trim(), type: form.type, status: form.status,
      startAt: new Date(form.startAt).toISOString(), endAt: new Date(form.endAt).toISOString(),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      location: form.location, attendeeName: form.attendeeName,
      attendeeEmail: form.attendeeEmail, notes: form.notes,
      assignedTo: isPersonal ? user?.id : form.assignedTo || null,
      leadId: isPersonal ? null : form.leadId || null,
      contactId: isPersonal ? null : form.contactId || null,
      propertyId: isPersonal ? null : form.propertyId || null,
      reminderMinutesBefore: isPersonal ? 0 : Number(form.reminderMinutesBefore) || 0,
    };
    try {
      if (editing) await updateAppointment(editing.id, payload);
      else await createAppointment(payload);
      setModalOpen(false);
      await load();
    } catch (e) {
      setError(e.serverMessage || e.message || t("calendar.errSave"));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!editing) return;
    if (!scopeReady || calendarLoading || (editing.calendarScope === "personal" ? "personal" : editing.workspaceInstanceId) !== scopeKey) {setError(scopeText.changed);return;}
    if (!confirm(t("calendar.confirmDelete"))) return;
    setSaving(true);
    try { await deleteAppointment(editing.id); setModalOpen(false); await load(); }
    catch (e) { setError(e.serverMessage || e.message || t("calendar.errDelete")); }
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
  const monthCells = Array.from({ length: 42 }, (_, i) => addDays(startOfWeek(startOfMonth(anchor)), i));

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

  const mobileText = (key, en, es, pt) => i18n.exists(`calendar.mobile.${key}`) ? t(`calendar.mobile.${key}`) : ({en,es,pt}[(locale||"en").split("-")[0]]||en);
  const mobilePeriodInsight = useMemo(() => {
    if (!items.length) return { label: scopeText.noPattern, pct: 0 };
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
          ? mobileText("morning","Morning","Mañana","Manhã")
          : key === "afternoon"
            ? mobileText("afternoon","Afternoon","Tarde","Tarde")
            : mobileText("evening","Evening","Noche","Noite"),
      pct: Math.round((count / Math.max(1, items.length)) * 100),
    };
  }, [items, t, locale, scopeText.noPattern]);

  const mobileBusiestDay = useMemo(() => {
    if (!items.length) return scopeText.noBusyDay;
    const counts = Array(7).fill(0);
    items.forEach((a) => { counts[a.start.getDay()] += 1; });
    const maxIndex = counts.indexOf(Math.max(...counts));
    return new Date(2026, 0, 4 + maxIndex).toLocaleDateString(locale, { weekday: "long" });
  }, [items, locale, scopeText.noBusyDay]);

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
      if (desktopType !== "all" && typeInfo(a.type).key !== desktopType) return false;
      if (desktopStatus !== "all" && a.status !== desktopStatus) return false;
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
    desktopStatus,
    desktopShowCanceled,
    desktopOnlyMine,
    desktopSearch,
    user?.id,
    t,
  ]);

  const desktopUpcoming = useMemo(() => {
    const now = new Date();
    return desktopItems
      .filter((a) => a.end >= now && a.status !== "canceled")
      .sort((a, b) => a.start - b.start)
      .slice(0, 3);
  }, [desktopItems]);

  const desktopMonthCells = monthCells;
  const displayWindow = hourWindow(gridDays, desktopItems, HOUR_PRESETS[hoursPreset]);
  const hours = Array.from({ length: displayWindow.end - displayWindow.start }, (_, i) => displayWindow.start + i);
  const desktopAgenda = useMemo(() => {
    const groups = new Map();
    [...desktopItems].sort((a,b) => a.start - b.start).forEach(a => {
      const key = startOfDay(a.start).toDateString();
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(a);
    });
    return [...groups.entries()];
  }, [desktopItems]);
  const desktopTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const resetDesktopFilters = () => {
    setDesktopType("all"); setDesktopStatus("all"); setDesktopSearch("");
    setDesktopOnlyMine(true); setDesktopShowCanceled(false);
  };
  const selectAnchorDate = value => {
    if (value) {
      const [year, month, day] = value.split("-").map(Number);
      setAnchor(new Date(year, month - 1, day, 12));
    }
  };
  const viewUpcomingAgenda = () => {
    setAnchor(desktopUpcoming.length ? new Date(desktopUpcoming[0].start) : new Date());
    setView("agenda");
  };

  const renderCalendarAccess = () => (
    <>
      {isPersonal && <div className="cal-access-note"><UserRound size={15}/>{scopeText.personal}</div>}
      {calendarScope?.mode === "select_workspace" && <div className="cal-access-picker">
        <span>{calendarScope.message}</span>
        <select aria-label={scopeText.selection} value="" disabled={scopeSwitching} onChange={e=>chooseWorkspace(e.target.value)}>
          <option value="" disabled>{scopeText.selection}</option>
          {(calendarScope.choices||[]).map(w=><option key={w.workspaceInstanceId} value={w.workspaceInstanceId}>{w.name}</option>)}
        </select>
      </div>}
      {calendarScope?.mode === "unavailable" && <div className="cal-load-message is-error" role="alert">{calendarScope.message} <button type="button" onClick={load}>{copy.retry}</button></div>}
      {calendarLoadError && <div className="cal-load-message is-error" role="alert">{calendarLoadError} <button type="button" onClick={load}>{copy.retry}</button></div>}
      {calendarLoading && <div className="cal-load-message" role="status">{copy.loading}</div>}
    </>
  );

  return (
    <div className="cal-page cal-reference-v2 cal-reference-v3">
      <section className="cal-mobile-shell">
        <div className="cal-mobile-top">
          <div className="cal-mobile-title">
            <h1>{t("calendar.title")}</h1>
            <p>{t("calendar.subtitle")}</p>
          </div>

        </div>

        {renderCalendarAccess()}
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

          <button type="button" className="cal-mobile-new" disabled={!scopeReady || calendarLoading} onClick={() => openNew()}>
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
        <header className="cal-desktop-topline">
          <div className="cal-header"><h1>{t("calendar.title")}</h1></div>
          <div className="cal-desktop-head-actions">
            <div className="cal-menu-anchor" data-calendar-menu>
              <button type="button" className="cal-btn" aria-expanded={desktopMenu === "settings"} onClick={() => toggleDesktopMenu("settings")}>
                <Settings size={19} />{t("calendar.desktop.settings")}
              </button>
              {desktopMenu === "settings" && <div className="cal-popover cal-settings-popover">
                <strong>{t("calendar.desktop.settings")}</strong>
                <label>{copy.hours}<select value={hoursPreset} onChange={e => setHoursPreset(Number(e.target.value))}>
                  <option value={0}>{copy.business}</option><option value={1}>{copy.extended}</option><option value={2}>{copy.full}</option>
                </select></label>
                <p>{copy.timeZone}: <b>{desktopTimeZone}</b></p>
                <button className="cal-btn" type="button" onClick={() => setDesktopMenu(null)}>{t("calendar.close")}</button>
              </div>}
            </div>
            <div className="cal-menu-anchor" data-calendar-menu>
              <div className="cal-new-split">
                <button type="button" className="cal-btn cal-btn-primary cal-new-appointment" disabled={!scopeReady || calendarLoading} onClick={() => { setDesktopMenu(null); openNew(); }}>
                  <Plus size={19} />{t("calendar.newAppointment")}
                </button>
                <button type="button" className="cal-btn cal-btn-primary cal-new-menu-trigger" disabled={!scopeReady || calendarLoading} aria-label={copy.quickCreate} aria-expanded={desktopMenu === "new"} onClick={() => toggleDesktopMenu("new")}><ChevronDown size={17} /></button>
              </div>
              {desktopMenu === "new" && <div className="cal-popover cal-new-menu">
                {TYPES.map(ty => <button type="button" key={ty.key} onClick={() => { setDesktopMenu(null); openNew({type:ty.key}); }}><span className="cal-type-dot" style={{background:DESKTOP_COLORS[ty.key]}} />{typeLabel(ty.key)}</button>)}
              </div>}
            </div>
          </div>
        </header>

        <div className="cal-desktop-content-grid">
          <div className="cal-desktop-main">
            <div className="cal-desktop-toolbar" role="group" aria-label={t("calendar.title")}>
              <div className="cal-desktop-navleft">
                <button type="button" className="cal-btn" onClick={() => setAnchor(new Date())}>{t("calendar.today")}</button>
                <button type="button" className="cal-btn cal-square-btn" aria-label={copy.previous} onClick={() => move(-1)}><ChevronLeft size={17} /></button>
                <button type="button" className="cal-btn cal-square-btn" aria-label={copy.next} onClick={() => move(1)}><ChevronRight size={17} /></button>
                <div className="cal-menu-anchor" data-calendar-menu>
                  <button type="button" className="cal-range" aria-label={copy.chooseDate + ": " + rangeLabel} aria-expanded={desktopMenu === "date"} onClick={() => toggleDesktopMenu("date")}>
                    {rangeLabel}<ChevronDown size={14} />
                  </button>
                  {desktopMenu === "date" && <div className="cal-popover cal-date-popover">
                    <label>{copy.chooseDate}<input type="date" value={toLocalInput(anchor).slice(0,10)} onChange={e => selectAnchorDate(e.target.value)} /></label>
                    <button type="button" className="cal-btn" onClick={() => setDesktopMenu(null)}>{t("calendar.close")}</button>
                  </div>}
                </div>
              </div>
              <button type="button" className="cal-btn cal-my-appointments" aria-pressed={desktopOnlyMine}
                aria-label={copy.mine} title={desktopOnlyMine ? copy.mine : copy.allAppointments}
                onClick={() => setDesktopOnlyMine(value => !value)}>
                <CalendarDays size={16} />{desktopOnlyMine ? copy.mine : copy.allAppointments}
              </button>
              <div className="cal-views" role="group" aria-label={t("calendar.title")}>
                {VIEWS.map(v => <button type="button" key={v} className={view === v ? "active" : ""} aria-pressed={view === v} onClick={() => setView(v)}>{v === "agenda" ? copy.list : t(`calendar.view.${v}`)}</button>)}
              </div>
              <label className="cal-searchbox"><Search size={17} /><input aria-label={t("calendar.desktop.searchPlaceholder")} value={desktopSearch} onChange={e => setDesktopSearch(e.target.value)} placeholder={t("calendar.desktop.searchPlaceholder")} /></label>
              <div className="cal-menu-anchor cal-toolbar-filter" data-calendar-menu>
                <button type="button" className={`cal-btn cal-filter-trigger ${desktopStatus !== "all" || desktopType !== "all" || desktopShowCanceled ? "is-active" : ""}`} aria-expanded={desktopMenu === "filters"} onClick={() => toggleDesktopMenu("filters")}><Filter size={17} />{t("calendar.desktop.filters")}</button>
                {desktopMenu === "filters" && <div className="cal-popover cal-filter-popover">
                  <strong>{t("calendar.desktop.filters")}</strong>
                  <label>{t("calendar.field.meetingType")}<select value={desktopType} onChange={e => setDesktopType(e.target.value)}>
                    <option value="all">{t("calendar.desktop.allTypes")}</option>
                    {TYPES.map(ty => <option key={ty.key} value={ty.key}>{typeLabel(ty.key)}</option>)}
                  </select></label>
                  <label>{t("calendar.field.status")}<select value={desktopStatus} onChange={e => { setDesktopStatus(e.target.value); if (e.target.value === "canceled") setDesktopShowCanceled(true); }}>
                    <option value="all">{copy.allStatuses}</option>
                    {STATUSES.map(status => <option key={status} value={status}>{t(`calendar.status.${status}`)}</option>)}
                  </select></label>
                  <label className="cal-popover-check"><input type="checkbox" checked={desktopShowCanceled} onChange={e => { setDesktopShowCanceled(e.target.checked); if (!e.target.checked && desktopStatus === "canceled") setDesktopStatus("all"); }} />{t("calendar.desktop.showCanceled")}</label>
                  <button type="button" className="cal-btn" onClick={() => { resetDesktopFilters(); setDesktopMenu(null); }}>{copy.reset}</button>
                </div>}
              </div>
            </div>

            {renderCalendarAccess()}
            <div className="cal-calendar-stage" aria-busy={calendarLoading}>
              {view === "agenda" ? (
                <div className="cal-agenda">
                  {scopeReady && !calendarLoading && !calendarLoadError && !desktopAgenda.length && <div className="cal-empty">{t("calendar.emptyRange")}</div>}
                  {desktopAgenda.map(([key, evs]) => <div key={key} className="cal-agenda-day">
                    <h4>{new Date(key).toLocaleDateString(locale, { weekday:"long", month:"long", day:"numeric" })}</h4>
                    {evs.map(a => <button type="button" key={a.id} className="cal-agenda-item" style={{borderLeftColor:typeInfo(a.type).color}} onClick={() => openView(a)}>
                      <span className="time">{fmtTime(a.start)} – {fmtTime(a.end)}</span><span><strong>{a.title}</strong>{a.attendeeName ? ` · ${a.attendeeName}` : ""}</span>
                    </button>)}
                  </div>)}
                </div>
              ) : view === "month" ? (
                <div className="cal-month">
                  {WEEKDAYS.map((w,i) => <div key={w} className="mh">{weekdayShort(i)}</div>)}
                  {desktopMonthCells.map((d,i) => {
                    const dayEvents = desktopItems.filter(a => sameDay(a.start,d));
                    return <div key={i} className={`cal-month-cell ${d.getMonth() === anchor.getMonth() ? "" : "muted"} ${isToday(d) ? "today" : ""}`}>
                      <button type="button" className="dn cal-month-date" onClick={() => { setAnchor(new Date(d)); setView("day"); }}>{d.getDate()}</button>
                      {dayEvents.slice(0,3).map(a => <button type="button" key={a.id} className="cal-chip" style={{background:typeInfo(a.type).bg,borderLeftColor:typeInfo(a.type).color}} onClick={() => openView(a)}>{fmtTime(a.start)} {a.title}</button>)}
                      {dayEvents.length > 3 && <button type="button" className="cal-chip cal-more-events" onClick={() => { setAnchor(new Date(d)); setView("day"); }}>{t("calendar.moreCount",{count:dayEvents.length-3})}</button>}
                    </div>;
                  })}
                </div>
              ) : (
                <>
                  <div className="cal-grid-wrap cal-grid-reference" style={{"--cal-hour-height":`${HOUR_HEIGHT}px`}}>
                    <div className={`cal-grid ${view === "day" ? "day" : ""}`}>
                      <div className="cal-corner" title={desktopTimeZone}><span>{desktopTimeZone}</span></div>
                      {gridDays.map(d => <div key={d.toISOString()} className={`cal-daycol-head ${isToday(d) ? "today" : ""}`}><strong>{weekdayShort(d.getDay())}</strong><span>{d.getDate()}</span></div>)}
                      <div className="cal-time-column">{hours.map(h => <div key={h} className="cal-hourlabel">{formatHour(h)}</div>)}</div>
                      {gridDays.map(d => <div key={d.toISOString()} className={`cal-daycol ${isToday(d) ? "today" : ""}`}>
                        {hours.map(h => <button type="button" key={h} className="cal-hourcell" disabled={!scopeReady || calendarLoading} aria-label={`${t("calendar.newAppointment")}: ${d.toLocaleDateString(locale)} ${formatHour(h)}`} onClick={() => { const at = new Date(d); at.setHours(h,0,0,0); openNew({at}); }} />)}
                        {dayCards(d,desktopItems,displayWindow).map(({appointment:a,top,height,lane,lanes}) => {
                          const info=typeInfo(a.type);
                          const title=`${a.title} · ${fmtTime(a.start)} – ${fmtTime(a.end)}`;
                          return <button type="button" key={a.id} title={title} aria-label={title} className={`cal-event cal-event-${info.key} ${a.status === "canceled" ? "is-canceled" : ""}`}
                            style={{top,height,left:`calc(${lane/lanes*100}% + 1px)`,width:`calc(${100/lanes}% - 2px)`,"--event-color":DESKTOP_COLORS[info.key],"--event-bg":info.bg}}
                            onClick={() => openView(a)}>
                            <span className="cal-event-title"><span className="cal-type-dot" /><strong>{a.title}</strong></span>
                            <span className="cal-event-time">{fmtTime(a.start)} – {fmtTime(a.end)}</span>
                          </button>;
                        })}
                      </div>)}
                    </div>
                  </div>
                  {hours.length > 9 && <p className="cal-scroll-hint">{copy.moreHours}</p>}
                </>
              )}
              <div className="cal-legend cal-reference-legend">
                {TYPES.map(ty => <span key={ty.key}><span className="dot" style={{background:DESKTOP_COLORS[ty.key]}} />{typeLabel(ty.key)}</span>)}
              </div>
            </div>

            <section className="cal-upcoming-wide">
              <div className="cal-upcoming-head"><h2>{copy.upcoming}</h2><button type="button" className="cal-agenda-link" onClick={viewUpcomingAgenda}>{copy.viewAgenda}</button></div>
              <div className="cal-upcoming-rows">
                {!calendarLoading && !calendarLoadError && desktopUpcoming.length ? desktopUpcoming.map(a => <button type="button" key={a.id} className="cal-upcoming-line" onClick={() => openView(a)}>
                  <span className="cal-upcoming-date"><CalendarDays size={20} /><strong>{a.start.toLocaleDateString(locale,{weekday:"short",month:"short",day:"numeric",year:"numeric"})}</strong></span>
                  <span className="cal-upcoming-time"><Clock3 size={20} /><span>{fmtTime(a.start)} – {fmtTime(a.end)}</span></span>
                  <span className="cal-upcoming-name"><span className="cal-type-dot" style={{background:DESKTOP_COLORS[typeInfo(a.type).key]}} /><span>{a.title}</span></span>
                </button>) : <p className="cal-upcoming-empty">{calendarLoading ? copy.loading : calendarLoadError ? calendarLoadError : !scopeReady ? scopeText.unavailable : t("calendar.nothingUpcoming")}</p>}
              </div>
            </section>
          </div>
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
            {isPersonal && <p className="cal-personal-form-note">{scopeText.noCrm}</p>}
            <div className="cal-form-body">
            <div className="cal-field">
              <label htmlFor="cal-appt-title">{t("calendar.field.title")}</label>
              <input id="cal-appt-title" autoFocus value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder={t("calendar.placeholderTitle")} />
            </div>
            <div className="cal-row2">
              <div className="cal-field">
                <label htmlFor="cal-appt-meetingType">{t("calendar.field.meetingType")}</label>
                <select id="cal-appt-meetingType" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
                  {TYPES.map((ty) => <option key={ty.key} value={ty.key}>{typeLabel(ty.key)}</option>)}
                </select>
              </div>
              <div className="cal-field">
                <label htmlFor="cal-appt-status">{t("calendar.field.status")}</label>
                <select id="cal-appt-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {STATUSES.map((s) => <option key={s} value={s}>{t(`calendar.status.${s}`)}</option>)}
                </select>
              </div>
            </div>
            <div className="cal-row2">
              <div className="cal-field">
                <label htmlFor="cal-appt-start">{t("calendar.field.start")}</label>
                <input id="cal-appt-start" type="datetime-local" value={form.startAt} onChange={(e) => setForm({ ...form, startAt: e.target.value })} />
              </div>
              <div className="cal-field">
                <label htmlFor="cal-appt-end">{t("calendar.field.end")}</label>
                <input id="cal-appt-end" type="datetime-local" value={form.endAt} onChange={(e) => setForm({ ...form, endAt: e.target.value })} />
              </div>
            </div>

            <div className="cal-row2">
              <div className="cal-field">
                <label htmlFor="cal-appt-attendeeName">{t("calendar.field.attendeeName")} ({copy.optional})</label>
                <input id="cal-appt-attendeeName" value={form.attendeeName} onChange={(e) => setForm({ ...form, attendeeName: e.target.value })} />
              </div>
              <div className="cal-field">
                <label htmlFor="cal-appt-attendeeEmail">{t("calendar.field.attendeeEmail")} ({copy.optional})</label>
                <input id="cal-appt-attendeeEmail" type="email" value={form.attendeeEmail} onChange={(e) => setForm({ ...form, attendeeEmail: e.target.value })} />
              </div>
            </div>
            <div className="cal-field">
              <label htmlFor="cal-appt-location">{t("calendar.field.location")}</label>
              <input id="cal-appt-location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder={t("calendar.placeholderLocation")} />
            </div>
            <div className="cal-field">
              <label htmlFor="cal-appt-notes">{t("calendar.field.notes")} ({copy.optional})</label>
              <textarea id="cal-appt-notes" rows={3} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
            </div>

              {!isPersonal && (
                <div className="cal-appointment-advanced" id="cal-appointment-advanced" ref={advancedAppointmentRef} hidden={!showAdvancedAppointment}>
            <div className="cal-row2">
              <div className="cal-field">
                <label htmlFor="cal-appt-assignedAgent">{t("calendar.field.assignedAgent")}</label>
                <select id="cal-appt-assignedAgent" disabled={isPersonal} value={form.assignedTo || ""} onChange={(e) => setForm({ ...form, assignedTo: e.target.value })}>
                  <option value="">{t("calendar.unassigned")}</option>
                  {agentOptions.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}{m.id === user?.id ? ` (${t("calendar.me")})` : ""}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cal-field">
                <label htmlFor="cal-appt-reminder">{t("calendar.field.reminder")}</label>
                <select id="cal-appt-reminder" disabled={isPersonal} value={form.reminderMinutesBefore} onChange={(e) => setForm({ ...form, reminderMinutesBefore: Number(e.target.value) })}>
                  {REMINDERS.map((r) => <option key={r.v} value={r.v}>{t(`calendar.reminder.${r.v}`)}</option>)}
                </select>
              </div>
            </div>

            <div className="cal-field cal-crm">
              <label htmlFor="cal-appt-crm">{t("calendar.field.contactLead")}</label>
              <div className="cal-crm-input cal-form-search"><Search size={17} aria-hidden="true" />
                <input id="cal-appt-crm"
                  value={crmQuery}
                  disabled={isPersonal}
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

            <div className="cal-field">
              <label htmlFor="cal-appt-propertyOptional">{t("calendar.field.propertyOptional")}</label>
              <select id="cal-appt-propertyOptional" disabled={isPersonal} value={form.propertyId || ""} onChange={(e) => setForm({ ...form, propertyId: e.target.value })}>
                <option value="">{t("calendar.noProperty")}</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>{p.title || p.address || t("calendar.untitledProperty")}</option>
                ))}
              </select>
            </div>

                </div>
              )}
            </div>
            <div className="cal-modal-actions">
              <div className="cal-form-secondary">
                {!isPersonal && <button type="button" className="cal-more-options" aria-expanded={showAdvancedAppointment} aria-controls="cal-appointment-advanced" disabled={saving} onClick={() => { setShowAdvancedAppointment(value => !value); setCrmOpen(false); }}>{copy.moreOptions}<ChevronDown size={14} /></button>}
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
