import './admin-reference.css';
import ChartsAdminPanel from './ChartsAdminPanel';
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  BadgeDollarSign,
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheckBig,
  CircleDollarSign,
  Clock3,
  CreditCard,
  Download,
  Filter,
  PauseCircle,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  TrendingUp,
  UserRoundX,
  X,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import billingCalendarApi from "../../api/billingCalendarApi";
import { nuveiRefund, nuveiRefundTransactions } from "../../api/nuveiApi";
import "./AdminBillingCalendar.css";

// The calendar data contract prevents an older backend from silently
// rendering misleading zeros after a frontend-only deployment.
const BILLING_DATA_VERSION = "46.1";
const checkBillingData = (value, valid) => {
  if (value?.apiVersion !== BILLING_DATA_VERSION) throw new Error("Billing Calendar backend version mismatch. Deploy backend v46.1 and check VITE_API_BASE_URL.");
  if (!valid(value) || !value.readAt) throw new Error("Invalid Billing Calendar response.");
  return value;
};
const STATUS_META = {
  scheduled: { labelKey: "scheduled", color: "#2563eb" },
  paid: { labelKey: "paid", color: "#10b981" },
  failed: { labelKey: "failed", color: "#ef4444" },
  past_due: { labelKey: "pastDue", color: "#f97316" },
  canceled: { labelKey: "canceled", color: "#64748b" },
  rescheduled: { labelKey: "rescheduled", color: "#7c3aed" },
};

const EXCEPTION_META = {
  failed_payments: { key: "failedPayments", Icon: AlertTriangle },
  past_due: { key: "pastDue", Icon: Clock3 },
  rescheduled: { key: "rescheduled", Icon: CalendarDays },
  needs_review: { key: "needsReview", Icon: Bell },
  refund_pending: { key: "refundPending", Icon: RefreshCw },
};

const activityIcon = (kind) => {
  switch (kind) {
    case "payment_success":
    case "renewed": return CircleCheckBig;
    case "payment_failed":
    case "past_due": return AlertTriangle;
    case "billing_date_updated": return CalendarDays;
    case "refund":
    case "refund_pending": return RotateCcw;
    case "paused": return PauseCircle;
    case "canceled": return XCircle;
    default: return ReceiptText;
  }
};

const money = (v, c = "USD", locale) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: c, maximumFractionDigits: 2 }).format(Number(v || 0));
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const dayTitle = (d, locale) => new Intl.DateTimeFormat(locale, { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(d);
const entryKey = (row) => row?.entryId || row?.id || row?.subscriptionId;
const utcToday = () => new Date(new Date().toISOString().slice(0,10) + "T12:00:00");
const totalLabel = (row, locale) => {
  if (!row) return "—";
  if (row.amounts && (Object.keys(row.amounts).length > 1 || row.unknownAmountCount)) {
    const values = Object.entries(row.amounts).map(([currency, amount]) => money(amount,currency,locale));
    return [...values, ...(row.unknownAmountCount ? ["—"] : [])].join(" + ") || "—";
  }
  const value = row.expectedAmount ?? row.amount;
  return value == null ? "—" : money(value,row.currency || "USD",locale);
};
const expectedAmount = (row) => row?.expectedAmount ?? row?.dueToday ?? row?.amount ?? null;
const asDate = (value) => value ? new Date(value) : null;
const dateLabel = (value, locale, withYear = true) => {
  const d = asDate(value);
  if (!d || Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", ...(withYear ? { year: "numeric" } : {}), timeZone: "UTC" }).format(d);
};
const dateTimeLabel = (value, locale) => {
  const d = asDate(value);
  if (!d || Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(d);
};

function monthDays(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
  const start = new Date(first); start.setDate(first.getDate() - first.getDay());
  const end = new Date(last); end.setDate(last.getDate() + (6 - last.getDay()));
  const rows = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) rows.push(new Date(d));
  return rows;
}

function weekDays(selectedDate) {
  const start = new Date(selectedDate);
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start); d.setDate(start.getDate() + i); return d;
  });
}

function StatusPill({ status, t }) {
  const meta = STATUS_META[status];
  const Icon = ({ scheduled: CalendarDays, paid: CircleCheckBig, failed: AlertTriangle, past_due: Clock3, canceled: XCircle, rescheduled: RefreshCw })[status] || Bell;
  return <span className={`abc-status ${meta ? status : "unknown"}`}><Icon aria-hidden="true" />{meta ? t(`adminBillingCalendar.status.${meta.labelKey}`) : status || "—"}</span>;
}

function StatCard({ tone, label, value, active, onClick }) {
  return <button type="button" className={`abc-day-stat ${tone} ${active ? "active" : ""}`} aria-pressed={active} onClick={onClick}>
    <span>{label}</span><strong>{value}</strong>
  </button>;
}

// Keep the overlay outside any transformed or scroll-clipped CRM page shell.
function Modal({ title, onClose, children, wide = false, variant = "", locked = false }) {
  const closeRef = useRef(null);
  const dialogRef = useRef(null);
  const closeAction = useRef(onClose);
  closeAction.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    (closeRef.current?.disabled ? dialogRef.current : closeRef.current)?.focus();
    const keydown = (event) => {
      if (event.key === "Escape") { event.preventDefault(); closeAction.current(); return; }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const controls = Array.from(dialogRef.current.querySelectorAll('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]')).filter(el => el.getClientRects().length);
      if (!controls.length) { event.preventDefault(); dialogRef.current.focus(); return; }
      const first = controls[0], last = controls[controls.length - 1], active = document.activeElement;
      if (!dialogRef.current.contains(active) || active === dialogRef.current || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", keydown);
    return () => { document.removeEventListener("keydown", keydown); if (previous?.isConnected) previous.focus?.(); };
  }, []);
  return createPortal(
    <div className="abc-page abc-dialog-root abc-modal-overlay" onMouseDown={onClose}>
      <div className={`abc-modal ${wide ? "wide" : ""} ${variant ? "abc-modal-" + variant : ""}`} ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="abc-modal-title" onMouseDown={(e) => e.stopPropagation()}>
        <header><h3 id="abc-modal-title">{title}</h3><button type="button" ref={closeRef} disabled={locked} aria-label="Close dialog" onClick={onClose}><X /></button></header>
        <div className="abc-modal-body">{children}</div>
      </div>
    </div>, document.body
  );
}

export default function AdminBillingCalendar() {
  const { t, i18n } = useTranslation();
  const locale = i18n.resolvedLanguage || i18n.language || undefined;
  const quickRef = useRef(null);
  const monthRequest = useRef(0), dayRequest = useRef(0), actionLock = useRef(false);
  const [reminder, setReminder] = useState(null);
  const [modalError, setModalError] = useState("");
  const [dayLoading, setDayLoading] = useState(true);
  const [monthLoaded, setMonthLoaded] = useState(false);
  const [overviewLoaded, setOverviewLoaded] = useState(false);
  const [dayLoaded, setDayLoaded] = useState(false);
  const [monthError, setMonthError] = useState("");
  const [dayError, setDayError] = useState("");
  const [nearby, setNearby] = useState({});
  const [lastReadAt, setLastReadAt] = useState(null);

  const [month, setMonth] = useState(utcToday);
  const [selectedDate, setSelectedDate] = useState(utcToday);
  const [view, setView] = useState("month");
  const [calendar, setCalendar] = useState({});
  const [overview, setOverview] = useState({});
  const [day, setDay] = useState({ summary: {}, customers: [], total: 0, page: 1, totalPages: 1 });
  const [upcoming, setUpcoming] = useState([]);
  const [activity, setActivity] = useState([]);
  const [exceptions, setExceptions] = useState({});
  const [status, setStatus] = useState("all");
  const [calendarFilter, setCalendarFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [selectedIds, setSelectedIds] = useState([]);
  const [openMenu, setOpenMenu] = useState(null);
  const [quickDate, setQuickDate] = useState("");
  const [quickTime, setQuickTime] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [modal, setModal] = useState(null);
  const [modalLoading, setModalLoading] = useState(false);
  const [customerDetail, setCustomerDetail] = useState(null);
  const [rescheduleRow, setRescheduleRow] = useState(null);
  const [rescheduleDate, setRescheduleDate] = useState("");
  const [rescheduleTime, setRescheduleTime] = useState("");
  const [changePlanRow, setChangePlanRow] = useState(null);
  const [newPlan, setNewPlan] = useState("solo");
  const [newCycle, setNewCycle] = useState("monthly");
  const [refundRow, setRefundRow] = useState(null);
  const [refundTxn, setRefundTxn] = useState(null);
  const [refundType, setRefundType] = useState("full");
  const [refundItemId, setRefundItemId] = useState("");
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("requested_by_admin");
  const [nuveiRefundRows, setNuveiRefundRows] = useState([]);
  const [refundSearch, setRefundSearch] = useState("");
  const [refundTotal, setRefundTotal] = useState(0);
  const [refundQuery, setRefundQuery] = useState({ offset: 0 });
  const [refundLoaded, setRefundLoaded] = useState(false);
  const refundRequest = useRef(0);
  const refundPageSize = 25;

  useEffect(() => {
    if (!filterOpen && !openMenu) return;
    const outside = event => {
      if (!event.target.closest?.(".abc-filter-wrap")) setFilterOpen(false);
      if (!event.target.closest?.(".abc-actions")) setOpenMenu(null);
    };
    const escape = event => {
      if (event.key === "Escape") { setFilterOpen(false); setOpenMenu(null); }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [filterOpen, openMenu]);

  const days = useMemo(() => monthDays(month), [month]);
  const currentWeek = useMemo(() => weekDays(selectedDate), [selectedDate]);
  const selectedRows = useMemo(() => dayLoaded && !dayLoading ? (day.customers || []).filter((r) => selectedIds.includes(entryKey(r))) : [], [day.customers, selectedIds, dayLoaded, dayLoading]);

  const showNotice = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(""), 4500);
  };

  const loadMonth = useCallback(async () => {
    const request = ++monthRequest.current;
    try {
      const mk = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, "0")}`;
      const [m, o, u, a, e] = await Promise.allSettled([
        billingCalendarApi.month(mk),
        billingCalendarApi.overview(mk),
        billingCalendarApi.upcoming({ limit: 5 }),
        billingCalendarApi.activity({ limit: 5 }),
        billingCalendarApi.exceptions(),
      ]);
      if (request !== monthRequest.current) return;
      const errors = [];
      let monthData, overviewData;
      try {
        if (m.status === "rejected") throw m.reason;
        monthData = checkBillingData(m.value, v => Array.isArray(v.days));
        const map = {};
        monthData.days.forEach(x => { map[x.date] = x; });
        setCalendar(map);
        setNearby({ previous: monthData.previousBillingDate, next: monthData.nextBillingDate });
        setMonthLoaded(true);
      } catch (err) {
        errors.push(err?.message || "Unable to load billing month.");
        setCalendar({}); setNearby({}); setMonthLoaded(false);
      }
      try {
        if (o.status === "rejected") throw o.reason;
        overviewData = checkBillingData(o.value, v => ["monthlyRevenue","activeSubscriptions","mrrForecast","failedPayments","churnRate"].every(k => typeof v[k] === "number" && Number.isFinite(v[k])));
        setOverview(overviewData); setOverviewLoaded(true);
      } catch (err) {
        errors.push(err?.message || "Unable to load billing overview.");
        setOverview({}); setOverviewLoaded(false);
      }
      // Don't display auxiliary results from a legacy data contract.
      const compatible = Boolean(monthData && overviewData);
      setUpcoming(compatible && u.status === "fulfilled" ? (u.value?.data || u.value || []) : []);
      setActivity(compatible && a.status === "fulfilled" ? (a.value?.data || a.value || []) : []);
      setExceptions(compatible && e.status === "fulfilled" ? (e.value || {}) : {});
      if (compatible) {
        for (const [name, result] of [["Upcoming billing days",u],["Recent activity",a],["Billing exceptions",e]]) {
          if (result.status === "rejected") errors.push(name + ": " + (result.reason?.message || "Unable to load."));
        }
      }
      if (compatible && !errors.length) setLastReadAt(monthData.readAt);
      setMonthError([...new Set(errors)].join(" · "));
    } catch (err) {
      if (request !== monthRequest.current) return;
      setMonthLoaded(false); setOverviewLoaded(false); setCalendar({}); setNearby({});
      setOverview({}); setUpcoming([]); setActivity([]); setExceptions({});
      setMonthError(err?.message || "Unable to load billing calendar.");
    }
  }, [month, t]);

  const loadDay = useCallback(async (page = 1, background = false) => {
    const request = ++dayRequest.current;
    if (!background) { setDayLoading(true); setDayLoaded(false); }
    try {
      const r = await billingCalendarApi.day(ymd(selectedDate), {
        page, limit: 7, status: status === "all" ? undefined : status, search: search || undefined,
      });
      if (request !== dayRequest.current) return;
      const data = checkBillingData(r, v => Array.isArray(v.customers) && ["scheduled","paid","failed","past_due"].every(k => typeof v.summary?.[k]?.count === "number"));
      setSelectedIds(ids => ids.filter(id => data.customers.some(row => entryKey(row) === id)));
      setDay(data); setDayLoaded(true); setDayError("");
    } catch (e) {
      if (request !== dayRequest.current) return;
      setDay({ summary: {}, customers: [], total: 0, page: 1, totalPages: 1 });
      setDayLoaded(false); setSelectedIds([]); setDayError(e?.message || "Unable to load billing day.");
    }
    finally { if (request === dayRequest.current) setDayLoading(false); }
  }, [selectedDate, status, search, t]);

  useEffect(() => { setCalendar({}); setMonthLoaded(false); setOverviewLoaded(false); setNearby({}); loadMonth(); return () => { ++monthRequest.current; }; }, [loadMonth]);
  useEffect(() => { setDayLoaded(false); setDayError(""); setDay({ summary: {}, customers: [], total: 0, page: 1, totalPages: 1 }); loadDay(1); setSelectedIds([]); return () => { ++dayRequest.current; }; }, [loadDay]);
  useEffect(() => {
    const refresh = () => { if (!document.hidden && !busy && !actionLock.current) { loadMonth(); loadDay(day.page || 1, true); } };
    const timer = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [loadMonth, loadDay, day.page, busy]);

  const refreshAll = async () => Promise.all([loadMonth(), loadDay(day.page || 1)]);

  const selectDate = (d) => {
    setDayLoading(true);
    setSelectedIds([]);
    setSelectedDate(new Date(d));
    setStatus("all");
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) {
      setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
    }
  };
  const movePeriod = (direction) => {
    if (view === "week") {
      const next = new Date(selectedDate);
      next.setDate(next.getDate() + direction * 7);
      selectDate(next);
    } else {
      selectDate(new Date(month.getFullYear(), month.getMonth() + direction, 1, 12));
    }
  };
  const toggleId = (id) => setSelectedIds((v) => v.includes(id) ? v.filter((x) => x !== id) : [...v, id]);
  const toggleStatus = (s) => setStatus((v) => v === s ? "all" : s);

  const statusKeys = (info) => Array.isArray(info?.statuses) ? info.statuses : Object.keys(info?.statuses || {});
  const calendarMatches = (info) => calendarFilter === "all" || statusKeys(info).includes(calendarFilter);

  const doBulkReschedule = async () => {
    if (!selectedRows.length || !quickDate || actionLock.current || selectedRows.some(r => !r.rescheduleEligible)) return;
    const time = quickTime || "12:00";
    const localDate = new Date(`${quickDate}T${time}:00Z`);
    if (Number.isNaN(localDate.getTime())) return setError(t("adminBillingCalendar.errors.invalidDate", { defaultValue: "Invalid billing date/time." }));
    const nextBilledAt = localDate.toISOString();
    if (!window.confirm(t("adminBillingCalendar.confirm.bulkReschedule", {
      defaultValue: `Reschedule ${selectedIds.length} subscription(s) to ${quickDate} at ${time}? The billing system must confirm the change.`,
      count: selectedIds.length, date: quickDate, time,
    }))) return;
    actionLock.current = true; setBusy(true); setError("");
    try {
      const result = await billingCalendarApi.bulkReschedule({ subscriptionIds: selectedRows.map(r=>r.subscriptionId), entries:selectedRows.map(r=>({subscriptionId:r.subscriptionId,entryId:r.entryId,date:r.date,previousBilledAt:r.billingAt,previousAmount:expectedAmount(r)})), nextBilledAt });
      if (result?.failed) {
        setError(t("adminBillingCalendar.messages.reschedulePartial", { defaultValue: `${result.succeeded || 0} updated, ${result.failed} failed.`, succeeded: result.succeeded || 0, failed: result.failed }));
      } else if (result?.success === true) {
        showNotice("Billing schedule updated after confirmation.");
      } else {
        throw new Error("Billing change was not confirmed.");
      }
      setSelectedIds([]);
      setQuickDate(""); setQuickTime("");
      selectDate(new Date(quickDate + "T12:00:00"));
      await loadMonth();
    } catch (e) { setError(e?.message || "Reschedule failed."); }
    finally { actionLock.current = false; setBusy(false); }
  };

  const reminderRow = async (row) => {
    setOpenMenu(null); setModalError(""); setReminder(null);
    setModal({ type: "reminder" }); setModalLoading(true);
    try {
      const current = await billingCalendarApi.reminderPreview(row.entryId, row.date);
      const email = current?.billingEmail;
      const amount = expectedAmount(current);
      if (!email || amount == null || !current.billingAt) throw new Error("Billing email, amount or due date is missing.");
      const due = dateTimeLabel(current.billingAt, locale);
      setReminder({ row:current, email, subject: `Payment reminder for ${dateLabel(current.billingAt, locale, false)}`, message: `Hi ${current.customerName}, your expected payment of ${money(amount, current.currency || "USD", locale)} is due on ${due} UTC. Please contact us if you have any questions.` });
    } catch (e) { setModalError(e.message || "Unable to load billing details."); }
    finally { setModalLoading(false); }
  };
  const bulkReminder = () => { if (selectedRows.length === 1 && selectedRows[0].reminderEligible) reminderRow(selectedRows[0]); };
  const sendReminder = async () => {
    if (!reminder || actionLock.current || !reminder.subject.trim() || !reminder.message.trim()) return;
    actionLock.current = true; setBusy(true); setModalError("");
    try {
      const result = await billingCalendarApi.sendEntryReminder(reminder.row.entryId, {
        date:reminder.row.date, billingAt:reminder.row.billingAt, email:reminder.email,
        expectedAmount:expectedAmount(reminder.row), status:reminder.row.status,
        subject:reminder.subject.trim(), message:reminder.message.trim(),
      });
      if (result?.sent !== true || result?.status !== "sent") throw new Error(result?.reason || result?.message || "Email provider did not accept the reminder.");
      setModal(null); showNotice("Payment reminder sent successfully.");
      await loadMonth();
    } catch (e) { setModalError(e.message || "Reminder failed."); }
    finally { actionLock.current = false; setBusy(false); }
  };

  const retryRow = async (row, quiet = false) => {
    const id = row.subscriptionId || row.id;
    const result = await billingCalendarApi.retryPayment(id);
    if (result?.automaticRetryManagedByPaddle) {
      if (result.updatePaymentMethodUrl && !quiet) window.open(result.updatePaymentMethodUrl, "_blank", "noopener,noreferrer");
      return { ...result, row };
    }
    return { ...result, row };
  };

  const bulkRetry = async () => {
    const eligible = selectedRows.filter((r) => r.retryEligible);
    if (!eligible.length) return setError(t("adminBillingCalendar.messages.noRetryEligible", { defaultValue: "None of the selected rows are failed or past due." }));
    setBusy(true); setError("");
    const results = [];
    for (const row of eligible) {
      try { results.push(await retryRow(row, true)); }
      catch (e) { results.push({ row, error: e?.message || "failed" }); }
    }
    setBusy(false);
    const manualUnsupported = results.filter((r) => r.automaticRetryManagedByPaddle);
    if (manualUnsupported.length) {
      setModal({ type: "retry-results", data: results });
    } else {
      showNotice(t("adminBillingCalendar.messages.retryRequested", { defaultValue: "Retry request completed." }));
    }
    await refreshAll();
  };

  const exportSelected = () => {
    if (!selectedRows.length) return;
    const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = [
      ["Customer", "Customer ID", "Plan", "Billing Time", "Status", "Subscription ID", "Paddle Subscription ID", "Transaction ID"],
      ...selectedRows.map((r) => [r.customerName, r.customerId, r.planName, r.billingAt || r.billingTime, r.status, r.subscriptionId, r.paddleSubscriptionId, r.paddleTransactionId]),
    ];
    const blob = new Blob([rows.map((r) => r.map(esc).join(",")).join("\r\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `billing-calendar-${ymd(selectedDate)}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const openAllUpcoming = async () => {
    setModalLoading(true); setModal({ type: "upcoming", data: [] });
    try { const r = await billingCalendarApi.upcoming({ limit: 90 }); setModal({ type: "upcoming", data: r?.data || r || [] }); }
    catch (e) { setError(e?.message || "Unable to load upcoming billing days."); setModal(null); }
    finally { setModalLoading(false); }
  };

  const openAllActivity = async () => {
    setModalLoading(true); setModal({ type: "activity", data: [] });
    try { const r = await billingCalendarApi.activity({ limit: 100 }); setModal({ type: "activity", data: r?.data || r || [] }); }
    catch (e) { setError(e?.message || "Unable to load billing activity."); setModal(null); }
    finally { setModalLoading(false); }
  };

  const openExceptions = async (type = "all") => {
    setModalLoading(true); setModal({ type: "exceptions", exceptionType: type, data: [] });
    try { const r = await billingCalendarApi.exceptionRecords({ type, limit: 200 }); setModal({ type: "exceptions", exceptionType: type, data: r?.data || [] }); }
    catch (e) { setError(e?.message || "Unable to load billing exceptions."); setModal(null); }
    finally { setModalLoading(false); }
  };

  const openCustomer = async (customerId) => {
    if (!customerId) return;
    setModalLoading(true); setModal({ type: "customer" }); setCustomerDetail(null);
    try { setCustomerDetail(await billingCalendarApi.customerDetail(customerId)); }
    catch (e) { setError(e?.message || "Unable to load customer."); setModal(null); }
    finally { setModalLoading(false); }
  };

  const openActivity = (item) => setModal({ type: "activity-detail", data: item });

  const openReschedule = (row) => {
    if (!row.rescheduleEligible) return;
    const d = asDate(row.billingAt);
    setModalError("");
    setRescheduleRow(row);
    setRescheduleDate(row.date);
    setRescheduleTime(`${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`);
    setModal({ type: "reschedule" });
    setOpenMenu(null);
  };

  const saveSingleReschedule = async () => {
    if (!rescheduleRow?.subscriptionId || !rescheduleDate || actionLock.current) return;
    const next = new Date(`${rescheduleDate}T${rescheduleTime || "12:00"}:00Z`);
    if (Number.isNaN(next.getTime()) || next <= new Date()) return setModalError("Choose a future billing date.");
    actionLock.current = true; setBusy(true); setModalError("");
    try {
      const result = await billingCalendarApi.reschedule(rescheduleRow.subscriptionId, { entryId:rescheduleRow.entryId, date:rescheduleRow.date, previousBilledAt:rescheduleRow.billingAt, previousAmount:expectedAmount(rescheduleRow), nextBilledAt:next.toISOString() });
      if (result?.success !== true || result?.confirmed !== true || !result?.nextBilledAt) throw new Error(result?.message || "Billing change not confirmed.");
      setModal(null); setRescheduleRow(null); setSelectedIds([]);
      selectDate(new Date(result.nextBilledAt.slice(0,10) + "T12:00:00"));
      await loadMonth();
      showNotice(result.manualCollectionOnly ? "Collection date updated. Paid-through access is unchanged." : "Billing schedule updated and confirmed.");
    } catch (e) { setModalError(e.message || "Reschedule failed."); }
    finally { actionLock.current = false; setBusy(false); }
  };

  const openChangePlan = (row) => {
    setChangePlanRow(row); setNewPlan((row.planName || "").toLowerCase().includes("business") ? "business" : (row.planName || "").toLowerCase().includes("scale") ? "scale" : "solo");
    setNewCycle((row.planPriceLabel || "").includes("year") ? "annual" : "monthly");
    setModal({ type: "change-plan" }); setOpenMenu(null);
  };

  const saveChangePlan = async () => {
    if (!changePlanRow?.customerId) return;
    setBusy(true);
    try {
      await billingCalendarApi.changeCustomerPlan(changePlanRow.customerId, { plan: newPlan, billingCycle: newCycle });
      setModal(null); showNotice(t("adminBillingCalendar.messages.planChanged", { defaultValue: "Customer plan updated." })); await refreshAll();
    } catch (e) { setError(e?.message || "Could not change plan."); }
    finally { setBusy(false); }
  };

  const pauseRow = async (row) => {
    setOpenMenu(null);
    if (!window.confirm(t("adminBillingCalendar.confirm.pause", { defaultValue: `Pause ${row.customerName}'s subscription at the next billing period?`, customer: row.customerName }))) return;
    setBusy(true); try { await billingCalendarApi.pauseSubscription(row.subscriptionId, { immediately: false }); showNotice("Subscription pause sent to Paddle and confirmed."); await refreshAll(); } catch (e) { setError(e?.message || "Pause failed."); } finally { setBusy(false); }
  };

  const cancelRow = async (row) => {
    setOpenMenu(null);
    if (!window.confirm(t("adminBillingCalendar.confirm.cancel", { defaultValue: `Cancel ${row.customerName}'s subscription at the end of the current billing period?`, customer: row.customerName }))) return;
    setBusy(true); try { await billingCalendarApi.cancelSubscription(row.subscriptionId, { immediately: false }); showNotice("Cancellation sent to Paddle and confirmed."); await refreshAll(); } catch (e) { setError(e?.message || "Cancel failed."); } finally { setBusy(false); }
  };

  const retrySingle = async (row) => {
    setOpenMenu(null); setBusy(true);
    try {
      const r = await retryRow(row);
      if (r?.automaticRetryManagedByPaddle) {
        showNotice(t("adminBillingCalendar.messages.paddleRetry", { defaultValue: "Paddle manages automatic retries. The secure payment-update page was opened when available." }));
      }
    } catch (e) { setError(e?.message || "Retry failed."); }
    finally { setBusy(false); }
  };

  const loadNuveiRefunds = async (params = {}) => {
    const request = ++refundRequest.current;
    const query = { ...params, offset: params.offset || 0 };
    setRefundQuery(query); setRefundLoaded(false); setModalError("");
    setNuveiRefundRows([]); setRefundTotal(0); setModalLoading(true);
    try {
      const r = await nuveiRefundTransactions({ ...query, limit: refundPageSize });
      if (request !== refundRequest.current) return;
      if (!Array.isArray(r?.data) || !Number.isFinite(Number(r?.total))) throw new Error("Invalid payment history response.");
      // Older refund endpoints omit the server-confirmed eligibility flag.
      if (r.data.some(row => typeof row.refundEligible !== "boolean")) throw new Error("Refund history backend is outdated. Deploy backend v46.1.");
      setNuveiRefundRows(r.data); setRefundTotal(Number(r.total)); setRefundLoaded(true);
    } catch (e) {
      if (request === refundRequest.current) setModalError(e?.message || "Unable to load Nuvei payment history.");
    } finally { if (request === refundRequest.current) setModalLoading(false); }
  };

  const openRefund = async (row) => {
    if (!row?.customerId) { setError("This payment has no confirmed customer identity. Use the global Refund Payment search."); return; }
    setOpenMenu(null); setRefundRow(row); setRefundSearch(""); setModalError("");
    setModal({ type: "nuveiRefund" });
    await loadNuveiRefunds({ userId: row.customerId });
  };

  const openRefundSearch = async () => {
    setRefundRow(null); setRefundSearch(""); setModalError(""); setError(""); setModal({ type: "nuveiRefund" });
    await loadNuveiRefunds();
  };

  const submitNuveiRefund = async (tx) => {
    const remaining = Number((Number(tx?.amount || 0) - Number(tx?.refundedAmount || 0)).toFixed(2));
    if (actionLock.current || modalLoading || !tx?.transactionId || tx.refundEligible !== true || !(remaining > 0)) return;
    if (!window.confirm(`Refund ${money(remaining, tx.currency || "USD", locale)} for ${tx.transactionId}?\n\nThis action is sent to Nuvei and updates the Cortexa transaction record.`)) return;
    actionLock.current = true; setBusy(true); setModalError("");
    try {
      const result = await nuveiRefund(tx.transactionId, remaining);
      if (result?.ok !== true) throw new Error(result?.message || "Nuvei did not confirm this refund. Verify the provider before retrying.");
      showNotice(`${result.message || "Refund processed."} Transaction ${tx.transactionId}`);
      await loadNuveiRefunds(refundQuery);
      await refreshAll();
    } catch (e) {
      // Refresh the history even if the outcome is uncertain; do not keep a
      // usable refund button for an outdated balance.
      await loadNuveiRefunds(refundQuery);
      setModalError(e?.message || "Nuvei refund failed. Verify the provider before retrying.");
    } finally { actionLock.current = false; setBusy(false); }
  };

  const s = dayLoading || !dayLoaded ? {} : day.summary || {};
  const renderDateCell = (d) => {
    const key = ymd(d), info = calendar[key], outside = (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()), active = key === ymd(selectedDate);
    const matched = !info || calendarMatches(info);
    const countLabel = info?.customerCount == null ? "" : `${Number(info.customerCount).toLocaleString(locale)} ${Number(info.customerCount) === 1 ? "payment" : "payments"}`;
    return <button type="button" key={key} className={`abc-date ${outside ? "outside" : ""} ${active ? "active" : ""} ${matched ? "" : "filtered-out"}`} aria-pressed={active} aria-label={`${dayTitle(d, locale)}${info ? ", " + countLabel + ", " + totalLabel(info, locale) : ""}`} onClick={() => selectDate(d)}>
      <span className="abc-date-number">{d.getDate()}</span>
      {info && <><em className="abc-date-count">{countLabel}</em><strong className="abc-date-amount" title={totalLabel(info,locale)}>{totalLabel(info,locale)}</strong><p className="abc-date-dots" aria-hidden="true">{statusKeys(info).map((x) => <i key={x} style={{ background: STATUS_META[x]?.color || "#64748b" }} />)}</p></>}
    </button>;
  };

  return <div className="abc-page">
    <div className="abc-title"><h1>{t("adminBillingCalendar.title")}</h1></div>
    {error && <div className="abc-error"><span>{error}</span><button onClick={() => setError("")}><X /></button></div>}
    {(monthError || dayError) && <div role="alert" className="abc-error abc-data-error"><span>{[...new Set([monthError, dayError].filter(Boolean))].join(" · ")}</span><button onClick={refreshAll}>Retry</button></div>}
    {notice && <div className="abc-notice">{notice}</div>}
    {busy && <div className="abc-busy">{t("common.loading")}</div>}

    <section className="abc-kpis">
      <div className="abc-kpi abc-kpi-purple"><div className="abc-kpi-copy"><span>{t("adminBillingCalendar.kpis.monthlyRevenue")}</span><strong>{overviewLoaded ? money(overview.monthlyRevenue, "USD", locale) : "—"}</strong><small>{ymd(month).slice(0,7) === ymd(utcToday()).slice(0,7) ? t("adminBillingCalendar.kpis.currentMonth") : new Intl.DateTimeFormat(locale, {month:"long",year:"numeric"}).format(month)}</small></div><i className="abc-kpi-icon"><BadgeDollarSign /></i></div>
      <div className="abc-kpi abc-kpi-green"><div className="abc-kpi-copy"><span>{t("adminBillingCalendar.kpis.activeSubscriptions")}</span><strong>{overviewLoaded ? Number(overview.activeSubscriptions || 0).toLocaleString(locale) : "—"}</strong><small>Active subscriptions</small></div><i className="abc-kpi-icon"><CreditCard /></i></div>
      <div className="abc-kpi abc-kpi-blue"><div className="abc-kpi-copy"><span>{t("adminBillingCalendar.kpis.mrrForecast")}</span><strong>{overviewLoaded ? money(overview.mrrForecast, "USD", locale) : "—"}</strong><small>{t("adminBillingCalendar.kpis.upcomingRenewals")}</small></div><i className="abc-kpi-icon"><TrendingUp /></i></div>
      <div className="abc-kpi abc-kpi-orange"><div className="abc-kpi-copy"><span>{t("adminBillingCalendar.kpis.failedPayments")}</span><strong>{overviewLoaded ? Number(overview.failedPayments || 0).toLocaleString(locale) : "—"}</strong><small>{t("adminBillingCalendar.kpis.needsAttention")}</small></div><i className="abc-kpi-icon"><AlertTriangle /></i></div>
      <div className="abc-kpi abc-kpi-violet"><div className="abc-kpi-copy"><span>{t("adminBillingCalendar.kpis.churnRate")}</span><strong>{overviewLoaded ? Number(overview.churnRate).toFixed(2) + "%" : "—"}</strong><small>{ymd(month).slice(0,7) === ymd(utcToday()).slice(0,7) ? t("adminBillingCalendar.kpis.currentMonth") : new Intl.DateTimeFormat(locale, {month:"long",year:"numeric"}).format(month)}</small></div><i className="abc-kpi-icon"><UserRoundX /></i></div>
    </section>

    <section className="abc-main">
      <article className="abc-calendar">
        <header className="abc-calendar-toolbar">
          <div className="abc-toolbar">
            <button type="button" onClick={() => selectDate(utcToday())}>{t("common.today")}</button>
            <button type="button" aria-label="Previous period" onClick={() => movePeriod(-1)}><ChevronLeft /></button>
            <button type="button" aria-label="Next period" onClick={() => movePeriod(1)}><ChevronRight /></button>
            <strong>{new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month)}</strong>
          </div>
          <div className="abc-view">
            {["month", "week", "list"].map((x) => <button type="button" key={x} className={view === x ? "active" : ""} aria-pressed={view === x} onClick={() => setView(x)}>{t(`adminBillingCalendar.views.${x}`)}</button>)}
            <div className="abc-filter-wrap">
              <button type="button" className={calendarFilter !== "all" || search || status !== "all" ? "active-filter" : ""} aria-label={t("adminBillingCalendar.filters")} aria-expanded={filterOpen} onClick={() => setFilterOpen((v) => !v)}><Filter /></button>
              {filterOpen && <div className="abc-filter-menu">
                <strong>{t("adminBillingCalendar.filters")}</strong>
                <button type="button" className={calendarFilter === "all" ? "active" : ""} onClick={() => { setCalendarFilter("all"); setFilterOpen(false); }}>{t("common.all")}</button>
                {Object.entries(STATUS_META).map(([k, m]) => <button type="button" key={k} className={calendarFilter === k ? "active" : ""} onClick={() => { setCalendarFilter(k); setFilterOpen(false); }}><i style={{ background: m.color }} />{t(`adminBillingCalendar.status.${m.labelKey}`)}</button>)}
                <div className="abc-filter-search"><label htmlFor="abc-day-search">Search selected day</label><div><Search size={15}/><input id="abc-day-search" value={search} onChange={e => setSearch(e.target.value)} placeholder={t("adminBillingCalendar.searchCustomers")}/></div></div>
                <button type="button" onClick={() => { setSearch(""); setStatus("all"); setCalendarFilter("all"); setFilterOpen(false); }}>Clear filters</button>
                <button type="button" className="abc-history-link" onClick={() => { setFilterOpen(false); openRefundSearch(); }}><RotateCcw /> Search older Nuvei payments</button>
              </div>}
            </div>
          </div>
        </header>
        <div className="abc-legend">{Object.entries(STATUS_META).map(([k, m]) => <button type="button" key={k} aria-pressed={calendarFilter === k} className={calendarFilter === k ? "active" : ""} onClick={() => setCalendarFilter((v) => v === k ? "all" : k)}><i style={{ background: m.color }} />{t(`adminBillingCalendar.status.${m.labelKey}`)}</button>)}</div>

        {!monthLoaded && <p className="abc-calendar-message">{monthError ? "Billing month unavailable." : "Loading billing month…"}</p>}
        
        {view !== "list" && <><div className="abc-week">{["sun", "mon", "tue", "wed", "thu", "fri", "sat"].map((x) => <b key={x}>{t(`adminBillingCalendar.weekdays.${x}`)}</b>)}</div><div className={`abc-grid ${view === "week" ? "abc-week-only" : ""}`}>{(view === "week" ? currentWeek : days).map(renderDateCell)}</div></>}
        {view === "list" && <div className="abc-calendar-list">{Object.values(calendar).filter(calendarMatches).sort((a, b) => String(a.date).localeCompare(String(b.date))).map((info) => <button key={info.date} aria-pressed={info.date === ymd(selectedDate)} onClick={() => selectDate(new Date(`${info.date}T12:00:00`))}><span><b>{new Intl.DateTimeFormat(locale, { weekday: "short", month: "short", day: "numeric" }).format(new Date(`${info.date}T12:00:00`))}</b><small>{info.customerCount} {t("adminBillingCalendar.customers", { defaultValue: "customers" })}</small></span><strong>{totalLabel(info,locale)}</strong><i className="abc-list-dots">{statusKeys(info).map((x) => <em key={x} style={{ background: STATUS_META[x]?.color || "#64748b" }} />)}</i><ChevronRight /></button>)}</div>}
        {monthLoaded && !Object.keys(calendar).length && (view === "list" || nearby.previous || nearby.next) && <div className="abc-calendar-message abc-month-empty">No recorded billing entries for this month. {nearby.previous && <button onClick={() => selectDate(new Date(nearby.previous + "T12:00:00"))}>Previous billing date: {nearby.previous}</button>}{nearby.next && <button onClick={() => selectDate(new Date(nearby.next + "T12:00:00"))}>Next billing date: {nearby.next}</button>}</div>}
      </article>

      <aside className="abc-day-panel" aria-label={`Payments on ${dayTitle(selectedDate, locale)}`}>
        <div className="abc-day-stats"><StatCard tone="scheduled" label={t("adminBillingCalendar.status.scheduled")} value={s.scheduled?.count ?? "—"} active={status === "scheduled"} onClick={() => toggleStatus("scheduled")} /><StatCard tone="paid" label={t("adminBillingCalendar.status.paid")} value={s.paid?.count ?? "—"} active={status === "paid"} onClick={() => toggleStatus("paid")} /><StatCard tone="failed" label={t("adminBillingCalendar.status.failed")} value={s.failed?.count ?? "—"} active={status === "failed"} onClick={() => toggleStatus("failed")} /><StatCard tone="pastdue" label={t("adminBillingCalendar.status.pastDue")} value={s.past_due?.count ?? "—"} active={status === "past_due"} onClick={() => toggleStatus("past_due")} /></div>
        {search && <div className="abc-active-search"><span>Search: {search}</span><button type="button" onClick={() => setSearch("")} aria-label="Clear customer search"><X size={14}/></button></div>}

        <div className="abc-payment-actions"><button disabled={busy || dayLoading || selectedRows.length !== 1 || !selectedRows[0]?.rescheduleEligible} onClick={() => openReschedule(selectedRows[0])}><CalendarDays /> Reschedule</button><button disabled={busy || dayLoading || (selectedRows.length > 0 && (selectedRows.length !== 1 || selectedRows[0]?.status !== "paid" || selectedRows[0]?.provider !== "nuvei" || !selectedRows[0]?.customerId))} onClick={() => selectedRows.length ? openRefund(selectedRows[0]) : openRefundSearch()}><RotateCcw /> Refund Payment</button><button disabled={busy || dayLoading || selectedRows.length !== 1 || !selectedRows[0]?.reminderEligible} onClick={bulkReminder}><Send /> Send reminder</button><button disabled={busy || dayLoading || !selectedRows.length} onClick={exportSelected}><Download /> Export</button></div>
        <table className="abc-table abc-payment-table"><thead><tr><th><div className="abc-customer-cell"><input aria-label="Select all visible payments" type="checkbox" checked={!!day.customers?.length && day.customers.every(r => selectedIds.includes(entryKey(r)))} onChange={e => setSelectedIds(e.target.checked ? day.customers.map(entryKey) : [])} />Customer</div></th><th>Expected amount</th><th>Status</th></tr></thead><tbody>{(!dayLoading ? day.customers || [] : []).map((r) => {
          const id = entryKey(r);
          return <tr key={r.id || id} className={selectedIds.includes(id) ? "abc-selected-row" : ""}><td><div className="abc-customer-cell"><input aria-label={`Select ${r.customerName} payment`} type="checkbox" checked={selectedIds.includes(id)} onChange={() => toggleId(id)} /><button className="abc-customer" disabled={!r.customerId} onClick={() => openCustomer(r.customerId)}><b>{r.customerName}</b></button></div></td><td title={r.amountEstimated ? "Expected amount; final charge may change." : undefined}>{expectedAmount(r) == null ? "—" : money(expectedAmount(r), r.currency || "USD", locale)}</td><td><div className="abc-status-cell"><StatusPill status={r.status} t={t} /><div className="abc-actions"><button type="button" aria-label={`Payment actions for ${r.customerName}`} aria-expanded={openMenu === id} onClick={() => setOpenMenu(openMenu === id ? null : id)}><ChevronRight /></button>{openMenu === id && <div className="abc-menu">
            <button disabled={!r.customerId} onClick={() => { setOpenMenu(null); openCustomer(r.customerId); }}>{t("adminBillingCalendar.actions.viewCustomer")}</button>
            <button disabled={!r.rescheduleEligible} onClick={() => openReschedule(r)}>{t("adminBillingCalendar.actions.rescheduleBilling")}</button>
            <button disabled={r.source !== "subscription"} onClick={() => openChangePlan(r)}>{t("adminBillingCalendar.actions.changePlan")}</button>
            <button disabled={r.source !== "subscription" || r.provider !== "paddle"} onClick={() => pauseRow(r)}>{t("adminBillingCalendar.actions.pauseSubscription")}</button>
            <button disabled={r.source !== "subscription" || r.provider !== "paddle"} onClick={() => cancelRow(r)}>{t("adminBillingCalendar.actions.cancelSubscription")}</button>
            <button disabled={!r.reminderEligible} onClick={() => reminderRow(r)}>{t("adminBillingCalendar.actions.sendReminder")}</button>
            {(r.provider === "nuvei" && r.status === "paid" && r.customerId) && <button onClick={() => openRefund(r)}>Refund Payment</button>}
            {r.retryEligible && <button onClick={() => retrySingle(r)}>{t("adminBillingCalendar.actions.retryPayment")}</button>}
          </div>}</div></div></td></tr>;
        })}</tbody></table>
        {dayLoading && <p>Loading payments…</p>}
        {!dayLoading && !dayLoaded && <p className="abc-calendar-message">Unable to load payments for this date. <button onClick={() => loadDay(1)}>Retry</button></p>}
        {!dayLoading && dayLoaded && !busy && !(day.customers || []).length && <div className="apr-calendar-empty"><CalendarDays size={36}/><strong>{search || status !== "all" ? "No payments match the selected filters." : "No billing activity for this date."}</strong></div>}
        {dayLoaded && Number(day.totalPages) > 1 && <footer className="abc-pagination"><span>{t("adminBillingCalendar.showing", { defaultValue: "Showing" })} {day.total ? ((day.page - 1) * 7) + 1 : 0}–{Math.min(day.page * 7, day.total || 0)} {t("common.of")} {day.total || 0} {t("adminBillingCalendar.customers", { defaultValue: "customers" })}</span><div><button disabled={day.page <= 1} onClick={() => loadDay(day.page - 1)}><ChevronLeft /></button><b>{day.page || 1}</b><button disabled={day.page >= day.totalPages} onClick={() => loadDay(day.page + 1)}><ChevronRight /></button></div></footer>}
      </aside>
    </section>

    <details className="abc-extra"><summary>Billing activity &amp; bulk actions <ChevronDown size={17}/></summary>
    <section className="abc-bottom">
      <article className="abc-card"><header><h3>{t("adminBillingCalendar.sections.upcomingBillingDays")}</h3><button onClick={openAllUpcoming}>{t("adminBillingCalendar.viewAll")} →</button></header>{(upcoming || []).map((x) => <button key={x.date} className="abc-row abc-upcoming" onClick={() => selectDate(new Date(`${x.date}T12:00:00`))}><span>{x.label || x.date}</span><small>{x.customerCount} {t("adminBillingCalendar.customers", { defaultValue: "customers" })}</small><b>{totalLabel(x,locale)}</b></button>)}</article>

      <article className="abc-card"><header><h3>{t("adminBillingCalendar.sections.recentActivity")}</h3><button onClick={openAllActivity}>{t("adminBillingCalendar.viewAll")} →</button></header>{(activity || []).map((x, i) => { const Icon = activityIcon(x.kind); return <button key={x.id || i} className={`abc-row abc-activity tone-${x.kind || "default"}`} onClick={() => openActivity(x)}><i><Icon /></i><span><b>{x.title}</b><small>{x.customerName}</small></span><time>{x.timeAgo}</time><strong>{x.amountLabel}</strong></button>; })}</article>

      <article className="abc-card"><header><h3>{t("adminBillingCalendar.sections.billingExceptions")}</h3><button onClick={() => openExceptions("all")}>{t("adminBillingCalendar.viewAll")} →</button></header>{Object.entries(EXCEPTION_META).map(([key, meta]) => { const countKey = meta.key === "failedPayments" ? "failedPayments" : meta.key; const count = exceptions[countKey]; const Icon = meta.Icon; return <button key={key} className={`abc-row abc-ex-row tone-${key}`} onClick={() => openExceptions(key)}><i><Icon /></i><span>{t(`adminBillingCalendar.exceptions.${meta.key}`)}</span><b>{count == null ? "—" : Number(count).toLocaleString(locale)}</b></button>; })}</article>

      <article className="abc-card abc-bulk"><header><h3>{t("adminBillingCalendar.sections.bulkActions")} <span>({selectedIds.length} {t("adminBillingCalendar.selected", { defaultValue: "selected" })})</span></h3></header><div className="abc-bulk-buttons">
        <button disabled={!selectedRows.length || selectedRows.some(r=>!r.rescheduleEligible) || busy} onClick={() => quickRef.current?.scrollIntoView({ behavior: "smooth", block: "center" })}><CalendarDays />{t("adminBillingCalendar.actions.reschedule")}</button>
        <button disabled={selectedRows.length !== 1 || busy || !selectedRows[0]?.reminderEligible} onClick={bulkReminder}><Send />{t("adminBillingCalendar.actions.sendReminder")}</button>
        <button disabled={!selectedRows.some(r=>r.retryEligible) || busy} onClick={bulkRetry}><RefreshCw />{t("adminBillingCalendar.actions.retryFailed")}</button>
        <button disabled={!selectedIds.length || busy} onClick={exportSelected}><Download />{t("adminBillingCalendar.actions.exportList")}</button>
      </div><div className="abc-quick" ref={quickRef}><h4>{t("adminBillingCalendar.quickReschedule")}</h4><div><span>{t("adminBillingCalendar.moveSelectedTo")}</span><input type="date" value={quickDate} onChange={(e) => setQuickDate(e.target.value)} /><input type="time" value={quickTime} onChange={(e) => setQuickTime(e.target.value)} /><button disabled={!selectedRows.length || selectedRows.some(r=>!r.rescheduleEligible) || !quickDate || busy} onClick={doBulkReschedule}>{t("adminBillingCalendar.actions.reschedule")}</button></div><small>Billing provider confirmation is required. Dates are UTC.</small></div></article>
    </section>

    <footer className="abc-footer"><div><CircleDollarSign />{monthError || dayError ? "Billing data unavailable or incomplete" : monthLoaded && overviewLoaded && dayLoaded ? "Live billing data · UTC" : "Loading billing data · UTC"}</div><div className="abc-sync-detail"><span className={monthError || dayError || !monthLoaded || !overviewLoaded || !dayLoaded ? "abc-sync-warning" : ""} /> <small>Last recorded change: {dateTimeLabel(overview.lastSyncAt, locale)} UTC · Last successful refresh: {dateTimeLabel(lastReadAt, locale)} UTC</small><button aria-label="Refresh billing data" onClick={refreshAll}><RefreshCw /></button></div></footer>

    </details>

    {modal && <Modal variant={modal.type} locked={busy || modalLoading} wide={["upcoming", "activity", "exceptions", "customer", "nuveiRefund"].includes(modal.type)} title={
      modal.type === "upcoming" ? t("adminBillingCalendar.sections.upcomingBillingDays") :
      modal.type === "activity" ? t("adminBillingCalendar.sections.recentActivity") :
      modal.type === "exceptions" ? t("adminBillingCalendar.sections.billingExceptions") :
      modal.type === "customer" ? t("adminBillingCalendar.actions.viewCustomer") :
      modal.type === "reschedule" ? "Reschedule payment" :
      modal.type === "reminder" ? "Send payment reminder" :
      modal.type === "change-plan" ? t("adminBillingCalendar.actions.changePlan") :
      modal.type === "nuveiRefund" ? "Refund Payment" :
      modal.type === "refund" ? t("adminBillingCalendar.actions.refund") :
      modal.type === "retry-results" ? t("adminBillingCalendar.actions.retryFailed") : "Activity"
    } onClose={() => { if (!busy && !modalLoading) setModal(null); }}>
      {modalLoading && <div className="abc-modal-loading">{t("common.loading")}</div>}

      {modal.type === "upcoming" && !modalLoading && <div className="abc-modal-list">{(modal.data || []).map((x) => <button key={x.date} onClick={() => { setModal(null); selectDate(new Date(`${x.date}T12:00:00`)); }}><CalendarDays /><span><b>{x.label || x.date}</b><small>{x.customerCount} {t("adminBillingCalendar.customers", { defaultValue: "customers" })}</small></span><strong>{totalLabel(x,locale)}</strong><ChevronRight /></button>)}</div>}

      {modal.type === "activity" && !modalLoading && <div className="abc-modal-list">{(modal.data || []).map((x) => { const Icon = activityIcon(x.kind); return <button key={x.id} onClick={() => openActivity(x)}><Icon /><span><b>{x.title}</b><small>{x.customerName} · {x.timeAgo}</small></span><strong>{x.amountLabel}</strong><ChevronRight /></button>; })}</div>}

      {modal.type === "activity-detail" && <div className="abc-detail-grid"><label>{t("adminBillingCalendar.table.customer")}</label><b>{modal.data?.customerName || "—"}</b><label>Activity</label><b>{modal.data?.title || "—"}</b><label>Time</label><b>{dateTimeLabel(modal.data?.happenedAt, locale)}</b><label>Transaction</label><b>{modal.data?.transactionId || "—"}</b><label>Subscription</label><b>{modal.data?.paddleSubscriptionId || modal.data?.subscriptionId || "—"}</b>{modal.data?.fromBilledAt && <><label>Previous billing</label><b>{dateTimeLabel(modal.data.fromBilledAt, locale)}</b></>}{modal.data?.toBilledAt && <><label>New billing</label><b>{dateTimeLabel(modal.data.toBilledAt, locale)}</b></>} {modal.data?.customerId && <button className="abc-primary" onClick={() => openCustomer(modal.data.customerId)}>{t("adminBillingCalendar.actions.viewCustomer")}</button>}</div>}

      {modal.type === "exceptions" && !modalLoading && <div className="abc-modal-list">{!(modal.data || []).length && <p className="abc-empty">{t("common.noData")}</p>}{(modal.data || []).map((r, i) => { const meta = EXCEPTION_META[r.exceptionType] || EXCEPTION_META.needs_review; const Icon = meta.Icon; return <button key={r.recordId || i} onClick={() => { if (r.toBilledAt) { setModal(null); selectDate(new Date(r.toBilledAt)); } else if (r.customerId) openCustomer(r.customerId); }}><Icon /><span><b>{t(`adminBillingCalendar.exceptions.${meta.key}`)}</b><small>{r.customerName} · {r.status || ""}</small></span><strong>{r.amount != null ? money(r.amount, r.currency || "USD", locale) : ""}</strong><ChevronRight /></button>; })}</div>}

      {modal.type === "customer" && !modalLoading && customerDetail && <div className="abc-customer-detail"><section><h4>{customerDetail.customer?.name || customerDetail.customer?.email}</h4><p>{customerDetail.customer?.email}</p><p>{customerDetail.customer?.phone || ""}</p></section><div className="abc-detail-grid"><label>Plan</label><b>{customerDetail.subscription?.plan || customerDetail.customer?.plan_label || "—"}</b><label>{t("common.status")}</label><b>{customerDetail.subscription?.status || customerDetail.customer?.status || "—"}</b><label>Next billing</label><b>{dateTimeLabel(customerDetail.subscription?.nextBillingDate, locale)}</b><label>Paddle subscription</label><b>{customerDetail.subscription?.paddleSubscriptionId || "—"}</b></div><h4>Payments</h4><div className="abc-mini-table">{(customerDetail.payments || []).slice(0, 10).map((p) => <div key={p.id}><span>{dateTimeLabel(p.payment_date || p.created_at, locale)}</span><b>{money(p.amount, p.currency || "USD", locale)}</b><em>{p.status}</em></div>)}</div></div>}

      {modalError && ["reschedule", "reminder", "nuveiRefund"].includes(modal.type) && <div role="alert" className="abc-error">{modalError}</div>}
      {modal.type === "reschedule" && <div className="abc-form abc-payment-form">
        <div className="abc-payment-summary abc-reschedule-summary">
          <b>{rescheduleRow?.customerName}</b><b>{expectedAmount(rescheduleRow) == null ? "—" : money(expectedAmount(rescheduleRow), rescheduleRow?.currency || "USD", locale)}</b>
        </div>
        <div className="abc-current-date"><span>Current date</span><b title={dateTimeLabel(rescheduleRow?.billingAt, locale) + " UTC"}>{dateLabel(rescheduleRow?.billingAt, locale)}</b></div>
        <label htmlFor="abc-new-date">New date <small>(UTC)</small></label>
        <input id="abc-new-date" type="date" min={ymd(utcToday())} value={rescheduleDate} onChange={e => setRescheduleDate(e.target.value)} title={`Current billing time ${rescheduleTime} UTC is retained`} />
        {rescheduleRow?.provider === "ecuador_bank" && <small>Manual collection date only. This does not extend paid access or initiate a payment.</small>}
        <div className="abc-payment-actions abc-dialog-actions"><button type="button" disabled={busy} onClick={() => setModal(null)}>Cancel</button><button type="button" className="abc-primary" disabled={!rescheduleDate || !rescheduleRow?.subscriptionId || busy} onClick={saveSingleReschedule}>Confirm reschedule</button></div>
      </div>}
      {modal.type === "reminder" && reminder && <div className="abc-form abc-payment-form">
        <div className="abc-payment-summary abc-reminder-summary">
          <div className="abc-summary-row"><span>To</span><div><b>{reminder.row.customerName}</b><small>{reminder.email}</small></div></div>
          <div className="abc-summary-row"><span>Payment</span><div title={dateTimeLabel(reminder.row.billingAt, locale) + " UTC"}>{money(expectedAmount(reminder.row), reminder.row.currency || "USD", locale)} · Due {dateLabel(reminder.row.billingAt, locale)}</div></div>
        </div>
        <label htmlFor="abc-subject">Subject</label>
        <input id="abc-subject" maxLength={200} value={reminder.subject} onChange={e => setReminder(v => ({...v, subject: e.target.value}))} />
        <label htmlFor="abc-message">Message</label>
        <textarea id="abc-message" rows={4} maxLength={10000} value={reminder.message} onChange={e => setReminder(v => ({...v, message: e.target.value}))} />
        <div className="abc-payment-actions abc-dialog-actions"><button type="button" disabled={busy} onClick={() => setModal(null)}>Cancel</button><button type="button" className="abc-primary" disabled={busy || !reminder.subject.trim() || !reminder.message.trim()} onClick={sendReminder}>Send reminder</button></div>
      </div>}

      {modal.type === "change-plan" && <div className="abc-form"><p>{changePlanRow?.customerName}</p><label>Plan</label><select value={newPlan} onChange={(e) => setNewPlan(e.target.value)}><option value="solo">Solo</option><option value="business">Business</option><option value="scale">Scale</option></select><label>Billing cycle</label><select value={newCycle} onChange={(e) => setNewCycle(e.target.value)}><option value="monthly">Monthly</option><option value="annual">Annual</option></select><button className="abc-primary" disabled={busy} onClick={saveChangePlan}>{t("adminBillingCalendar.actions.changePlan")}</button></div>}

      {modal.type === "nuveiRefund" && <div className="abc-form abc-refund-form">
        {!refundRow && <><label htmlFor="abc-refund-search">Search Nuvei payments</label><form className="abc-search" onSubmit={e => { e.preventDefault(); if (!modalLoading && !busy) loadNuveiRefunds({ search: refundSearch }); }}><div><Search /><input id="abc-refund-search" value={refundSearch} maxLength={200} onChange={(e) => setRefundSearch(e.target.value)} placeholder="Transaction ID, customer name, email or reference" /></div><button type="submit" disabled={modalLoading || busy}>Search</button></form></>}
        {refundRow && <p><b>{refundRow.customerName}</b> — select a successful Nuvei transaction to refund.</p>}
        {!modalLoading && !refundLoaded && <p>Payment history could not be loaded. <button disabled={busy} onClick={() => loadNuveiRefunds(refundQuery)}>Retry</button></p>}
        {!modalLoading && refundLoaded && (nuveiRefundRows.length === 0 ? <p>No Nuvei payments found for this search.</p> : <div className="abc-refund-list">{nuveiRefundRows.map((tx) => {
          const remaining = Number((Number(tx.amount || 0) - Number(tx.refundedAmount || 0)).toFixed(2));
          const eligible = tx.refundEligible === true && remaining > 0;
          return <div className="abc-refund-row" key={tx.id}><div><b>{tx.transactionId || "No provider transaction ID"}</b><small>{tx.customerName || tx.customerEmail || "Customer"} · {dateTimeLabel(tx.createdAt, locale)} UTC</small><small>{tx.kind} · {tx.status}{tx.reference ? " · " + tx.reference : ""}</small></div><strong>{tx.amount == null ? "—" : money(tx.amount, tx.currency || "USD", locale)}</strong>{eligible ? <button className="abc-primary" disabled={busy} onClick={() => submitNuveiRefund(tx)}>Refund {money(remaining, tx.currency || "USD", locale)}</button> : <span>{tx.status}</span>}</div>;
        })}</div>)}
        {!modalLoading && refundLoaded && refundTotal > 0 && <div className="abc-refund-pagination"><span>{refundQuery.offset + 1}–{Math.min(refundQuery.offset + nuveiRefundRows.length, refundTotal)} of {refundTotal} payments</span><button disabled={busy || !refundQuery.offset} onClick={() => loadNuveiRefunds({...refundQuery, offset: Math.max(0, refundQuery.offset-refundPageSize)})}>Previous</button><button disabled={busy || refundQuery.offset+refundPageSize >= refundTotal} onClick={() => loadNuveiRefunds({...refundQuery, offset:refundQuery.offset+refundPageSize})}>Next</button></div>}
      </div>}

      {modal.type === "retry-results" && <div className="abc-modal-list">{(modal.data || []).map((r, i) => <div className="abc-retry-row" key={i}><span><b>{r.row?.customerName}</b><small>{r.error || r.message || "Paddle automatic recovery is active."}</small></span>{r.updatePaymentMethodUrl && <button onClick={() => window.open(r.updatePaymentMethodUrl, "_blank", "noopener,noreferrer")}>Open secure payment update</button>}</div>)}</div>}
    </Modal>}
  <details className="abc-extra abc-charts-extra"><summary>Cortexa Charts Billing Calendar <ChevronDown size={17}/></summary><div className="apr-charts-calendar"><ChartsAdminPanel mode="calendar" /></div></details>
</div>;
}
