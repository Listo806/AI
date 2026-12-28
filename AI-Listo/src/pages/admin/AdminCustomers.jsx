import DatafastAdminPayments from './DatafastAdminPayments';
import apiClient from "../../api/apiClient";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import {
  Users,
  UserCheck,
  DollarSign,
  TrendingUp,
  Percent,
  Gift,
  Search,
  Download,
  Upload,
  Plus,
  Eye,
  Pencil,
  MoreHorizontal,
  X,
  Mail,
  Phone,
  CreditCard,
  Filter,
  ChevronDown,
  Info,
  Receipt,
  Activity as ActivityIcon,
  StickyNote,
  Globe,
  BriefcaseBusiness,
  Rocket,
  UserRound,
  RefreshCw,
  ChevronLeft,
  ChevronRight,
  Zap,
  Plug,
  Copy,
  MapPin,
  MessageCircle,
  Gauge,
  ShoppingCart,
  CalendarDays,
  Hourglass,
  CircleCheckBig,
  TriangleAlert,
  CircleX,
  Layers3,
  Bookmark,
  Send,
  Languages,
  Trash2,
} from "lucide-react";
import {
  getCustomersHub,
  getCustomersSummary,
  getCustomerDetail,
  addCustomerNote,
  deleteCustomerNote,
  changeCustomerPlan,
  deactivateCustomer,
  deleteCustomerHub,
  exportCustomersHubCsv,
  importCustomers,
  createCustomer,
  updateCustomerInfo,
  sendCustomerEmail,
  getEmailTemplateCatalog,
  previewCustomerTemplateEmail,
  sendCustomerTemplateEmail,
  getCustomerTeam,
  addCustomerTeamMember,
  changeCustomerMemberRole,
  setCustomerMemberSeat,
  removeCustomerTeamMember,
  transferCustomerOwnership,
  getPlanConfig,
  setPlanConfig,
  resetPlanConfig,
  getCustomerIds,
} from "../../api/platformApi";
import aiUnitsApi from "../../api/aiUnitsApi";
import AdminPlans from "./AdminPlans";
import BulkEmailModal from "../../components/BulkEmailModal";
import DirectEmailModal from "../../components/DirectEmailModal";
import EmailAuditModal from "../../components/EmailAuditModal";
import EmailComposer from "../../components/EmailComposer";
import EmailPreview from "../../components/EmailPreview";
import "../platform/platform.css";
import "./AdminCustomers.css";

const TABS = [
  { key: "all", label: "All Customers", Icon: Users },
  { key: "registered", label: "Registered (Sign-ups)", Icon: UserCheck },
  { key: "free", label: "Free", Icon: Gift },
  { key: "checkout_pending", label: "Checkout Pending", Icon: Hourglass },
  { key: "trialing", label: "Trialing", Icon: Hourglass },
  { key: "active", label: "Active Paid", Icon: CircleCheckBig },
  { key: "past_due", label: "Past Due", Icon: TriangleAlert },
  { key: "canceled", label: "Canceled", Icon: CircleX },
];

const PLAN_OPTIONS = [
  { value: "free", label: "Free ($0)" },
  { value: "solo", label: "Solo ($197)" },
  { value: "business", label: "Business ($347)" },
  { value: "scale", label: "Scale ($497)" },
];

// Plan filter only: also lets admins isolate incomplete registrations. NOT added
// to PLAN_OPTIONS because that feeds the assign-plan modals, where "no plan" is not
// an assignable plan.
const PLAN_FILTER_OPTIONS = [
  ...PLAN_OPTIONS,
  { value: "registered", label: "Registered - No Plan" },
];

const DONUT_COLORS = [
  "#2563eb",
  "#16a34a",
  "#f59e0b",
  "#7c3aed",
  "#06b6d4",
  "#ef4444",
  "#94a3b8",
];
const AVATAR_COLORS = [
  "#2563eb",
  "#7c3aed",
  "#0d9488",
  "#ea580c",
  "#db2777",
  "#0891b2",
  "#4f46e5",
  "#16a34a",
];

const STATUS_LABEL = {
  active: "Active",
  free: "Free",
  checkout_pending: "Checkout Pending",
  trialing: "Trialing",
  registered: "Registered",
  past_due: "Past Due",
  canceled: "Canceled",
  failed: "Failed",
};

const normalizeCustomerPlan = (customer) => {
  const raw = customer?.selected_plan || customer?.plan_id || "";

  const plan = String(raw).trim().toLowerCase();

  if (plan === "team") return "business";
  if (plan === "growth") return "scale";

  return plan;
};

const getCustomerPlanLabel = (customer) => {
  const plan = normalizeCustomerPlan(customer);

  if (plan === "free") return "Free";
  if (plan === "solo") return "Solo";
  if (plan === "business") return "Business";
  if (plan === "scale") return "Scale";

  return customer?.plan_label || "Registered";
};

const getCustomerStatusLabel = (customer, status) => {
  const plan = normalizeCustomerPlan(customer);

  const hasPlan = ["free", "solo", "business", "scale"].includes(plan);

  if (status === "registered") {
    return hasPlan ? "Checkout Pending" : "Registered - No Plan";
  }

  return STATUS_LABEL[status] || status;
};

const usd = (n) =>
  n == null || isNaN(Number(n))
    ? "—"
    : `$${Number(n).toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
const fmtDate = (d) =>
  !d
    ? "—"
    : new Date(d).toLocaleDateString("en-US", {
        year: "numeric",
        month: "short",
        day: "numeric",
      });
const fmtTime = (d) =>
  !d
    ? ""
    : new Date(d).toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
      });
const fmtDateTime = (d) => (!d ? "—" : `${fmtDate(d)} ${fmtTime(d)}`);
const relDays = (d) => {
  if (!d) return "";
  const days = Math.round((new Date(d).getTime() - Date.now()) / 86400000);
  if (isNaN(days)) return "";
  if (days === 0) return "today";
  return days > 0
    ? `in ${days} day${days !== 1 ? "s" : ""}`
    : `${-days} day${days !== -1 ? "s" : ""} ago`;
};
const initials = (name, email) => {
  const base = String(name || "").trim();
  if (base) {
    const p = base.split(/\s+/);
    return (
      ((p[0]?.[0] || "") + (p[1]?.[0] || "")).toUpperCase() ||
      base[0].toUpperCase()
    );
  }
  return (
    String(email || "?")
      .trim()[0]
      ?.toUpperCase() || "?"
  );
};
const avatarColor = (seed) => {
  const s = String(seed || "");
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return AVATAR_COLORS[h % AVATAR_COLORS.length];
};

// Registration country display: flag emoji + English country name derived from
// the stored ISO-3166 alpha-2 code. Falls back to the raw code, then to "Unknown".
let REGION_NAMES = null;
try {
  REGION_NAMES = new Intl.DisplayNames(["en"], { type: "region" });
} catch {
  REGION_NAMES = null;
}
const flagEmoji = (code) => {
  const cc = String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return "";
  return String.fromCodePoint(
    ...[...cc].map((ch) => 127397 + ch.charCodeAt(0)),
  );
};
const countryName = (code) => {
  const cc = String(code || "").toUpperCase();
  if (!/^[A-Z]{2}$/.test(cc)) return cc || "";
  try {
    return (REGION_NAMES && REGION_NAMES.of(cc)) || cc;
  } catch {
    return cc;
  }
};
// Where the customer is, inside the Country column that was always there. A
// United States customer with a known state reads "Texas, USA"; without one they
// read "United States", and everyone else keeps their country unchanged. The
// country itself is always still stored.
function CountryCell({ code, state }) {
  if (!code) return <span className="cxc-muted">Unknown</span>;
  const flag = flagEmoji(code);
  const name = countryName(code);
  const isUs = String(code).toUpperCase() === "US";
  const label = isUs && state ? `${state}, USA` : name;
  return (
    <span className="cxc-country" title={label}>
      {flag ? `${flag} ` : ""}
      {label}
    </span>
  );
}

// Multi-select country filter: a dropdown of checkboxes so several countries can be
// selected at once (e.g. Chile + Argentina + Spain + Ecuador for one Spanish bulk
// email). `value` is an array of country codes (and/or "Unknown"); onChange gets the
// next array. Empty array = All Countries (no filter).
function CountryMultiSelect({ options = [], value = [], onChange }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef(null);
  const selected = new Set(value);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  const toggle = (code) => {
    const next = new Set(selected);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange(Array.from(next));
  };

  const label =
    selected.size === 0
      ? "All Countries"
      : selected.size === 1
        ? [...selected][0] === "Unknown"
          ? "Unknown"
          : `${flagEmoji([...selected][0])} ${countryName([...selected][0])}`
        : `${selected.size} countries`;

  const filtered = q.trim()
    ? options.filter((o) => {
        const nm = o.key === "Unknown" ? "unknown" : `${countryName(o.key)} ${o.key}`.toLowerCase();
        return nm.includes(q.trim().toLowerCase());
      })
    : options;

  return (
    <div className="cxc-msel" ref={ref}>
      <button
        type="button"
        className="cxc-select cxc-msel-btn"
        onClick={() => setOpen((o) => !o)}
        title="Filter by country"
      >
        <Globe size={16} className="cxc-msel-globe" />
        <span className="cxc-msel-label">{label}</span>
        <ChevronDown size={14} />
      </button>
      {open && (
        <div className="cxc-msel-pop" role="listbox" aria-label="Countries">
          <div className="cxc-msel-top">
            <input
              className="cxc-msel-search"
              placeholder="Search country…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              autoFocus
            />
            {selected.size > 0 && (
              <button type="button" className="cxc-msel-clear" onClick={() => onChange([])}>
                Clear
              </button>
            )}
          </div>
          <div className="cxc-msel-list">
            {filtered.length === 0 && <div className="cxc-msel-empty">No matches</div>}
            {filtered.map((cnt) => (
              <label key={cnt.key} className="cxc-msel-item">
                <input
                  type="checkbox"
                  checked={selected.has(cnt.key)}
                  onChange={() => toggle(cnt.key)}
                />
                <span className="cxc-msel-name">
                  {cnt.key === "Unknown"
                    ? "Unknown"
                    : `${flagEmoji(cnt.key)} ${countryName(cnt.key)}`}
                </span>
                {cnt.count != null && <span className="cxc-msel-count">{cnt.count}</span>}
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// CSV parsing for import
function parseCsv(text) {
  const rows = [];
  let field = "",
    row = [],
    q = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch !== "\r") field += ch;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => String(c).trim() !== ""));
}
function csvToCustomers(rows) {
  if (!rows.length) return [];
  const header = rows[0].map((h) => String(h).trim().toLowerCase());
  const idx = (names) => header.findIndex((h) => names.includes(h));
  const map = {
    email: idx(["email", "email address"]),
    name: idx(["name", "full name"]),
    phone: idx(["phone", "phone number"]),
    plan: idx(["plan", "plan_id", "plan_label"]),
    language: idx(["language", "lang"]),
    source: idx(["source", "source_label", "signup_source"]),
  };
  const out = [];
  for (let i = 1; i < rows.length; i += 1) {
    const r = rows[i];
    const get = (k) => (map[k] >= 0 ? String(r[map[k]] || "").trim() : "");
    const email = get("email");
    if (!email) continue;
    out.push({
      email,
      name: get("name") || undefined,
      phone: get("phone") || undefined,
      plan: get("plan") || undefined,
      language: get("language") || undefined,
      source: get("source") || undefined,
    });
  }
  return out;
}

function Donut({ data }) {
  const total = (data || []).reduce((s, d) => s + (d.count || 0), 0) || 1;
  const r = 40,
    c = 2 * Math.PI * r;
  let acc = 0;
  return (
    <svg width="80" height="80" viewBox="0 0 96 96" style={{ flexShrink: 0 }}>
      <g transform="translate(48,48) rotate(-90)">
        <circle r={r} fill="none" stroke="#eef2f7" strokeWidth="13" />
        {(data || []).map((d, i) => {
          const frac = (d.count || 0) / total;
          const el = (
            <circle
              key={i}
              r={r}
              fill="none"
              stroke={DONUT_COLORS[i % DONUT_COLORS.length]}
              strokeWidth="13"
              strokeDasharray={`${frac * c} ${c - frac * c}`}
              strokeDashoffset={-acc * c}
            />
          );
          acc += frac;
          return el;
        })}
      </g>
    </svg>
  );
}

function DonutCard({ title, rows }) {
  const total = (rows || []).reduce((s, r) => s + (r.count || 0), 0) || 1;
  return (
    <div className="cxc-card">
      <div className="cxc-card-title">{title}</div>
      <div className="cxc-donut-body">
        <Donut data={rows} />
        <div className="cxc-legend">
          {(rows || []).length === 0 && (
            <div className="cxc-muted" style={{ fontSize: 12 }}>
              No data
            </div>
          )}
          {(rows || []).map((r, i) => (
            <div className="cxc-legend-row" key={r.key}>
              <span
                className="cxc-dot"
                style={{ background: DONUT_COLORS[i % DONUT_COLORS.length] }}
              />
              <span className="cxc-legend-key">{r.key}</span>
              <span className="cxc-legend-val">{r.count.toLocaleString()}</span>
              <span className="cxc-legend-pct">
                {Math.round((r.count / total) * 100)}%
              </span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}


function AnalyticsRing({
  rows = [],
  centerValue,
  centerLabel = "Total",
  size = 96,
  stroke = 13,
}) {
  const safeTotal = rows.reduce(
    (sum, row) => sum + Math.max(0, Number(row?.count || 0)),
    0,
  );
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  return (
    <div
      className="cxc-analytics-ring-wrap"
      style={{ "--cxc-ring-size": `${size}px` }}
    >
      <svg
        className="cxc-analytics-ring"
        viewBox="0 0 96 96"
        role="img"
        aria-label={`${safeTotal.toLocaleString()} total`}
      >
        <g transform="translate(48,48) rotate(-90)">
          <circle
            className="cxc-analytics-ring-track"
            r={radius}
            fill="none"
            strokeWidth={stroke}
          />

          {safeTotal > 0 &&
            rows.map((row, index) => {
              const count = Math.max(0, Number(row?.count || 0));
              const fraction = Math.min(1, count / safeTotal);
              const dash = fraction * circumference;

              const circle = (
                <circle
                  key={`${row?.key || index}-${index}`}
                  r={radius}
                  fill="none"
                  stroke={
                    row?.color ||
                    DONUT_COLORS[index % DONUT_COLORS.length]
                  }
                  strokeWidth={stroke}
                  strokeLinecap="butt"
                  strokeDasharray={`${dash} ${Math.max(
                    0,
                    circumference - dash,
                  )}`}
                  strokeDashoffset={-offset * circumference}
                />
              );

              offset += fraction;
              return circle;
            })}
        </g>
      </svg>

      <div className="cxc-analytics-ring-center">
        <strong>
          {Number(centerValue ?? safeTotal).toLocaleString()}
        </strong>
        {centerLabel && <span>{centerLabel}</span>}
      </div>
    </div>
  );
}

function AnalyticsBreakdownCard({
  className = "",
  title,
  subtitle,
  icon,
  rows = [],
}) {
  const safeTotal = rows.reduce(
    (sum, row) => sum + Math.max(0, Number(row?.count || 0)),
    0,
  );

  return (
    <article
      className={`cxc-card cxc-analytics-breakdown-card ${className}`}
    >
      <div className="cxc-analytics-card-head">
        <div className="cxc-analytics-card-icon">
          {icon}
        </div>

        <div className="cxc-analytics-card-copy">
          <div className="cxc-analytics-card-title-row">
            <div>
              <h3>{title}</h3>
              {subtitle && <p>{subtitle}</p>}
            </div>

            <ChevronRight
              className="cxc-analytics-card-arrow"
              size={20}
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      <div className="cxc-analytics-card-body">
        <AnalyticsRing
          rows={rows}
          centerValue={safeTotal}
        />

        <div className="cxc-analytics-legend">
          {rows.map((row, index) => {
            const count = Math.max(0, Number(row?.count || 0));
            const pct =
              safeTotal > 0
                ? Math.round((count / safeTotal) * 1000) / 10
                : 0;

            return (
              <div
                className="cxc-analytics-legend-row"
                key={row?.key || index}
              >
                <span
                  className="cxc-analytics-dot"
                  style={{
                    background:
                      row?.color ||
                      DONUT_COLORS[index % DONUT_COLORS.length],
                  }}
                />

                <span className="cxc-analytics-legend-label">
                  {row?.label || row?.key}
                </span>

                <strong>{count.toLocaleString()}</strong>

                <span className="cxc-analytics-legend-pct">
                  {pct}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </article>
  );
}


function Kpi({ variant, icon, label, value, sub, subClass }) {
  return (
    <div className={`cxc-kpi cxc-kpi--${variant}`} title={sub || undefined}>
      <div className="cxc-kpi-top">
        <div className="cxc-kpi-icon">{icon}</div>
        <div className="cxc-kpi-label">{label}</div>
      </div>
      <div className="cxc-kpi-value">{value}</div>
      <div className={`cxc-kpi-sub ${subClass || "muted"}`}>{sub}</div>
    </div>
  );
}

function Menu({ open, onClose, children, className }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const h = (e) => {
      if (ref.current && !ref.current.contains(e.target)) onClose();
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div ref={ref} className={`cxc-menu ${className || ""}`}>
      {children}
    </div>
  );
}

// Combined "Users & Seats" filter: the roles group and the seat-status group in
// one dropdown (replaces the two separate selects) per the approved reference.
// Still drives the same two backend params (usersRole, seatStatus), so a role
// and a seat status can both be active at once.
const USS_ROLE_OPTS = [
  { v: "owner", label: "Owner" },
  { v: "admin", label: "Admin" },
  { v: "agent", label: "Agent / User" },
  { v: "owner_only", label: "Owner Only" },
  { v: "has_additional", label: "Has Additional Users" },
  { v: "multiple", label: "Multiple Users" },
];
const USS_SEAT_OPTS = [
  { v: "available", label: "Seats Available" },
  { v: "full", label: "Seats Full" },
  { v: "one_user", label: "1 User" },
  { v: "multiple_users", label: "Multiple Users" },
  { v: "unused", label: "Unused Seats" },
];

function UsersSeatsFilter({ usersRole, seatStatus, setFilter }) {
  const [open, setOpen] = useState(false);
  const roleLabel = USS_ROLE_OPTS.find((o) => o.v === usersRole)?.label;
  const seatLabel = USS_SEAT_OPTS.find((o) => o.v === seatStatus)?.label;
  const summary =
    [roleLabel, seatLabel].filter(Boolean).join(" · ") || "Users & Seats";
  const active = usersRole !== "all" || seatStatus !== "all";
  return (
    <div className="cxc-uss">
      <button
        type="button"
        className={`cxc-select cxc-uss-btn ${active ? "active" : ""}`}
        onClick={() => setOpen((o) => !o)}
        title="Users & Seats"
      >
        <Users size={14} />
        <span className="cxc-uss-label">{summary}</span>
        <ChevronDown size={14} />
      </button>
      <Menu open={open} onClose={() => setOpen(false)} className="cxc-uss-menu">
        <div className="cxc-uss-head">Users &amp; Seats</div>
        <button
          className={`cxc-uss-item ${usersRole === "all" && seatStatus === "all" ? "sel" : ""}`}
          onClick={() => {
            setFilter("usersRole", "all");
            setFilter("seatStatus", "all");
          }}
        >
          All Users &amp; Seats
        </button>
        {USS_ROLE_OPTS.map((o) => (
          <button
            key={o.v}
            className={`cxc-uss-item ${usersRole === o.v ? "sel" : ""}`}
            onClick={() => setFilter("usersRole", o.v)}
          >
            {o.label}
          </button>
        ))}
        <div className="cxc-uss-div" />
        <button
          className={`cxc-uss-item ${seatStatus === "all" ? "sel" : ""}`}
          onClick={() => setFilter("seatStatus", "all")}
        >
          All Seat Statuses
        </button>
        {USS_SEAT_OPTS.map((o) => (
          <button
            key={o.v}
            className={`cxc-uss-item ${seatStatus === o.v ? "sel" : ""}`}
            onClick={() => setFilter("seatStatus", o.v)}
          >
            {o.label}
          </button>
        ))}
      </Menu>
    </div>
  );
}

export default function AdminCustomers() {
  const [rows, setRows] = useState([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState(null);
  const [bankRecurring,setBankRecurring]=useState(null);
  // Stable Country-filter options: captured from the unfiltered view so picking a
  // country never collapses the dropdown to only that country (this filter exists
  // to compare countries, so you must be able to switch between them freely).
  const [countryOpts, setCountryOpts] = useState([]);
  // Same idea for the acquisition Source filter: keep the full option list even
  // once a source is selected, so sources can be compared freely.
  const [sourceOpts, setSourceOpts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState("all");
  const [filters, setFilters] = useState({
    q: "",
    plan: "all",
    billing: "all",
    paymentStatus: "all",
    source: "all",
    language: "all",
    country: "all",
    usersRole: "all",
    seatStatus: "all",
    from: "",
    to: "",
  });
  const [moreFilters, setMoreFilters] = useState(false);
  const [draftFilters, setDraftFilters] = useState(null);
  const filterRef = useRef(null);
  useEffect(() => { const close = e => { if (!filterRef.current?.contains(e.target)) setDraftFilters(null); }; document.addEventListener("mousedown", close); return () => document.removeEventListener("mousedown", close); }, []);
  const [page, setPage] = useState(1);
  const [rowsPerPage, setRowsPerPage] = useState(10);
  const [selected, setSelected] = useState(new Set());
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const [bulkFailures, setBulkFailures] = useState([]);
  const [detail, setDetail] = useState({ id: null, tab: "overview" });
  const [showAdd, setShowAdd] = useState(false);
  const [changePlanFor, setChangePlanFor] = useState(null);
  const [sendEmailFor, setSendEmailFor] = useState(null);
  const [templateEmailFor, setTemplateEmailFor] = useState(null);
  const [showPlans, setShowPlans] = useState(false);
  const [importing, setImporting] = useState(false);
  const [bulkMenu, setBulkMenu] = useState(false);
  const [moreMenu, setMoreMenu] = useState(false);
  const [rowMenu, setRowMenu] = useState(null);
  // Recipients for the bulk-email campaign modal (array of { id }), or null.
  const [bulkEmailFor, setBulkEmailFor] = useState(null);
  const [showDirectEmail, setShowDirectEmail] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const [showAudit, setShowAudit] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    apiClient.request("/ecuador/bank-checkout/admin/recurring/summary").then(setBankRecurring).catch(()=>setBankRecurring(null));
    const params = {
      ...filters,
      tab,
      limit: rowsPerPage,
      offset: (page - 1) * rowsPerPage,
    };
    Promise.all([getCustomersHub(params), getCustomersSummary(params)])
      .then(([list, sum]) => {
        setRows(list?.data || []);
        setTotal(list?.total || 0);
        setSummary(sum || null);
        // Refresh the Country dropdown options only from the unfiltered view, so
        // selecting a country keeps the full list available to switch between.
        if ((filters.country || "all") === "all") {
          const cs = sum?.breakdowns?.country;
          if (Array.isArray(cs)) setCountryOpts(cs);
        }
        if ((filters.source || "all") === "all") {
          const ss = sum?.breakdowns?.source;
          if (Array.isArray(ss)) setSourceOpts(ss);
        }
      })
      .catch(() => {
        setRows([]);
        setTotal(0);
      })
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(filters), tab, page, rowsPerPage]);
  useEffect(() => {
    load();
  }, [load]);

  const setFilter = (k, v) => {
    setSelected(new Set());
    setPage(1);
    setFilters((f) => ({ ...f, [k]: v }));
  };
  const clearFilters = () => {
    setPage(1);
    setFilters({
      q: "",
      plan: "all",
      billing: "all",
      paymentStatus: "all",
      source: "all",
      language: "all",
      country: "all",
      usersRole: "all",
      seatStatus: "all",
      from: "",
      to: "",
    });
  };

  const toggleSelect = (id) =>
    setSelected((p) => {
      const n = new Set(p);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggleAll = () =>
    setSelected((p) => {
      const n = new Set(p);
      allChecked
        ? rows.forEach((r) => n.delete(r.id))
        : rows.forEach((r) => n.add(r.id));
      return n;
    });
  const selectedRows = rows.filter((r) => selected.has(r.id));

  const onExport = () =>
    exportCustomersHubCsv({ ...filters, tab }).catch(() =>
      alert("Export failed."),
    );

  const onImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setImporting(true);
    try {
      const customers = csvToCustomers(parseCsv(await file.text()));
      if (!customers.length) {
        alert("No rows with an email column were found.");
        return;
      }
      const res = await importCustomers(customers);
      const r = res?.data ?? res;
      alert(
        `Import finished.\nCreated: ${r?.created ?? 0}\nUpdated: ${r?.updated ?? 0}\nSkipped: ${r?.skipped ?? 0}`,
      );
      load();
    } catch (err) {
      alert(err?.message || "Import failed.");
    } finally {
      setImporting(false);
    }
  };

  const onDelete = async (row) => {
    if (
      !window.confirm(
        `Delete this customer from the list?\n\n${row.email}\n\nRemoves them from Customers and blocks access. Payment records are kept.`,
      )
    )
      return;
    try {
      await deleteCustomerHub(row.id);
      load();
    } catch {
      alert("Could not delete.");
    }
  };
  const onDeactivate = async (row) => {
    if (
      !window.confirm(
        `Deactivate ${row.email}? They keep their data but cannot sign in.`,
      )
    )
      return;
    try {
      await deactivateCustomer(row.id);
      load();
    } catch {
      alert("Could not deactivate.");
    }
  };

  // Open the real bulk-email campaign modal for ALL selected customers (across
  // pages, not just the visible page). Sends through Cortexa/SendGrid — no BCC,
  // no local mail app.
  const openBulkEmail = () => {
    if (!selected.size) return;
    setBulkMenu(false);
    setBulkEmailFor(Array.from(selected).map((id) => ({ id })));
  };
  // Kept name for the Bulk Actions menu item; now opens the campaign modal.
  const bulkEmail = openBulkEmail;

  // "Select all matching this filter": fetch every matching id (explicit, capped)
  // and select them, so the admin always approves exactly who is included.
  const selectAllMatching = async () => {
    setSelectingAll(true);
    try {
      const res = await getCustomerIds({ ...filters, tab });
      const ids = res?.ids || [];
      setSelected(new Set(ids));
      if (res?.capped) {
        alert(
          `Selection capped at ${ids.length} customers. Narrow the filter to include the rest.`,
        );
      }
    } catch {
      alert("Could not select all matching customers.");
    } finally {
      setSelectingAll(false);
    }
  };
  const clearSelection = () => setSelected(new Set());
  const bulkExportSelected = () => {
    if (!selectedRows.length) return;
    const fields = [
      "email",
      "name",
      "phone",
      "language",
      "plan_label",
      "billing",
      "status",
      // Acquisition, matching the full export on the server.
      "source_label",
      "first_touch_medium",
      "first_touch_campaign",
      "first_touch_landing_route",
      "first_visit_at",
      "country",
      "state",
      "ltv",
    ];
    const header = fields.join(",");
    const body = selectedRows
      .map((r) =>
        fields
          .map((f) => {
            const raw = r[f] == null ? "" : String(r[f]);
            // Keep a cell that starts with a formula character as plain text,
            // the same way the full export on the server does.
            const v = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
            return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
          })
          .join(","),
      )
      .join("\n");
    const blob = new Blob([`${header}\n${body}`], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "selected-customers.csv";
    a.click();
    URL.revokeObjectURL(url);
    setBulkMenu(false);
  };
  const bulkAction = async (fn, label) => {
    if (!selectedRows.length) return;
    if (
      !window.confirm(`${label} ${selectedRows.length} selected customer(s)?`)
    )
      return;
    for (const r of selectedRows) {
      try {
        await fn(r.id);
      } catch {
        /* continue */
      }
    }
    setSelected(new Set());
    setBulkMenu(false);
    load();
  };

  const deleteSelectedCustomers = async () => {
    if (bulkDeleting || !selected.size) return;
    const ids = Array.from(selected);
    if (!window.confirm(`Delete these ${ids.length} customer records? This removes them from Customers and blocks access. Payment records are kept.`)) return;
    setBulkDeleting(true);
    setBulkFailures([]);
    setBulkProgress({ done: 0, total: ids.length });
    const failures = [];
    let deleted = 0;
    // Bounded batches avoid flooding the API and preserve per-customer permissions.
    for (let start = 0; start < ids.length; start += 5) {
      const batch = ids.slice(start, start + 5);
      const results = await Promise.allSettled(batch.map(async (id) => {
        const result = await deleteCustomerHub(id);
        if (result?.deleted === false || result?.success === false) throw new Error(result.message || "Deletion rejected");
        return result;
      }));
      results.forEach((result, index) => {
        if (result.status === "fulfilled") deleted += 1;
        else failures.push({ id: batch[index], reason: result.reason?.message || "Request failed" });
      });
      setBulkProgress({ done: Math.min(start + batch.length, ids.length), total: ids.length });
    }
    setSelected(new Set(failures.map((failure) => failure.id)));
    setBulkFailures(failures);
    setBulkMenu(false);
    setBulkDeleting(false);
    load();
    window.alert(`Deleted ${deleted} of ${ids.length} customers.${failures.length ? `\nFailed: ${failures.length}\n${failures.slice(0, 10).map((f) => `${f.id}: ${f.reason}`).join("\n")}` : ""}`);
  };

  const oneSelected = () => {
    if (selectedRows.length !== 1) {
      alert("Select exactly one customer for this action.");
      return null;
    }
    return selectedRows[0];
  };

  const kpis = summary?.kpis;
  const totalPages = Math.max(1, Math.ceil(total / rowsPerPage));
  // Keep the current page in range if the total shrinks (delete, bulk actions,
  // import, refresh) so the admin is never stranded on an empty out-of-range page.
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);
  const pageList = () => {
    const out = [];
    const add = (n) => out.push(n);
    if (totalPages <= 7) {
      for (let i = 1; i <= totalPages; i += 1) add(i);
      return out;
    }
    add(1);
    if (page > 3) add("…");
    for (
      let i = Math.max(2, page - 1);
      i <= Math.min(totalPages - 1, page + 1);
      i += 1
    )
      add(i);
    if (page < totalPages - 2) add("…");
    add(totalPages);
    return out;
  };

  const planBreakdown = Array.isArray(summary?.breakdowns?.plan)
    ? summary.breakdowns.plan
    : [];

  const getPlanCount = (...aliases) => {
    const normalizedAliases = aliases.map((v) =>
      String(v).trim().toLowerCase(),
    );

    const match = planBreakdown.find((item) => {
      // Match on the stable machine id first (free/solo/business/scale); the
      // display label (e.g. "Solo ($197)") is not a reliable key.
      const id = String(item?.id ?? "")
        .trim()
        .toLowerCase();
      if (id && normalizedAliases.includes(id)) return true;
      const key = String(
        item?.key ?? item?.plan ?? item?.label ?? item?.name ?? "",
      )
        .trim()
        .toLowerCase();

      return normalizedAliases.includes(key);
    });

    return Number(match?.count ?? match?.value ?? 0) || 0;
  };

  const customersByPlan = [
    {
      key: "free",
      label: "FREE",
      count: getPlanCount("free"),
      price: "Free accounts",
      Icon: UserRound,
      tone: "free",
    },
    {
      key: "solo",
      label: "SOLO",
      count: getPlanCount("solo"),
      price: "$197 / month",
      Icon: UserRound,
      tone: "solo",
    },
    {
      key: "business",
      label: "BUSINESS",
      count: getPlanCount("business", "team"),
      price: "$347 / month",
      Icon: BriefcaseBusiness,
      tone: "business",
    },
    {
      key: "scale",
      label: "SCALE",
      count: getPlanCount("scale", "growth"),
      price: "$497 / month",
      Icon: Rocket,
      tone: "scale",
    },
  ];

  const activeCustomersByPlan = customersByPlan.reduce(
    (sum, planItem) => sum + planItem.count,
    0,
  );

  const registeredTotal = Number(kpis?.totalRegistered ?? total ?? 0) || 0;
  const customerStatusRows = [
    {
      key: "Free",
      count: Number(summary?.tabs?.free ?? getPlanCount("free") ?? 0) || 0,
      color: "#ff6b00",
    },
    {
      key: "Checkout Pending",
      count: Number(summary?.tabs?.checkout_pending ?? 0) || 0,
      color: "#ff9f0a",
    },
    {
      key: "Registered / No Plan",
      count: Number(summary?.tabs?.registered ?? 0) || 0,
      color: "#ff2d20",
    },
    {
      key: "Paid",
      count:
        Number(
          summary?.tabs?.active ??
            kpis?.activeCustomers ??
            0,
        ) || 0,
      color: "#00c853",
    },
  ];

  const breakdownCount = (rows, ids = [], labels = []) => {
    const list = Array.isArray(rows) ? rows : [];
    const match = list.find((item) => {
      const id = String(item?.id ?? "").trim().toLowerCase();
      const key = String(item?.key ?? item?.label ?? item?.name ?? "")
        .trim()
        .toLowerCase();
      return (
        ids.some((candidate) => id === String(candidate).toLowerCase()) ||
        labels.some((candidate) => key === String(candidate).toLowerCase())
      );
    });
    return Number(match?.count ?? match?.value ?? 0) || 0;
  };

  const activitySource =
    summary?.breakdowns?.customerActivity ??
    summary?.breakdowns?.customer_activity ??
    summary?.customerActivity ??
    summary?.customer_activity ??
    [];
  const customerActivityRows = [
    {
      key: "Active Today",
      count: breakdownCount(activitySource, ["today"], ["Active Today"]),
      color: "#00c853",
    },
    {
      key: "Active Last 7 Days",
      count: breakdownCount(
        activitySource,
        ["last_7_days"],
        ["Active Last 7 Days"],
      ),
      color: "#0b7cff",
    },
    {
      key: "Inactive 7–30 Days",
      count: breakdownCount(
        activitySource,
        ["inactive_7_30"],
        ["Inactive 7–30 Days", "Inactive 7-30 Days"],
      ),
      color: "#ff9f0a",
    },
    {
      key: "Inactive 30+ Days",
      count: breakdownCount(
        activitySource,
        ["inactive_30_plus"],
        ["Inactive 30+ Days"],
      ),
      color: "#ff2d20",
    },
  ];

  const workspaceSource =
    summary?.breakdowns?.workspaceOpportunity ??
    summary?.breakdowns?.workspace_opportunity ??
    summary?.workspaceOpportunity ??
    summary?.workspace_opportunity ??
    [];
  const workspaceOpportunityRows = [
    {
      key: "No Workspace",
      count: breakdownCount(workspaceSource, ["none"], ["No Workspace"]),
      color: "#ff2d20",
    },
    {
      key: "Has Workspace",
      count: breakdownCount(
        workspaceSource,
        ["has_workspace"],
        ["Has Workspace"],
      ),
      color: "#00c853",
    },
    {
      key: "Workspace Trial / Pending",
      count: breakdownCount(
        workspaceSource,
        ["trial_pending"],
        ["Workspace Trial / Pending"],
      ),
      color: "#ffc400",
    },
    {
      key: "Paid Workspace",
      count: breakdownCount(
        workspaceSource,
        ["paid_workspace"],
        ["Paid Workspace"],
      ),
      color: "#1837ff",
    },
  ];

  const analyticsTotal = Number(registeredTotal || 0);

  const planRingRows = customersByPlan.map((plan, index) => ({
    key: plan.label,
    count: plan.count,
    color: ["#0ecb48", "#ff9500", "#0969ff", "#7c3aed"][index],
  }));


  return (
    <div className="cxc-page">
      {/* cxc-scale shrinks the whole page ~6% per client; kept OFF the modals
          below so their full-screen overlays are never scaled down. */}
      <div className="cxc-scale">
        {/* Header */}
        <div className="cxc-header">
          <div>
            <h1 className="cxc-title">Subscriptions</h1>

          </div>

        </div>

        {/* KPI cards (full width) */}
        <div className="cxc-kpis">
          <Kpi
            variant="blue"
            icon={<Users size={18} />}
            label="Total Registered"
            value={kpis ? kpis.totalRegistered.toLocaleString() : "—"}
            sub={kpis ? `+${kpis.newThisWeek} this week` : ""}
            subClass="pos"
          />
          <Kpi
            variant="green"
            icon={<UserCheck size={18} />}
            label="Active Customers"
            value={kpis ? kpis.activeCustomers.toLocaleString() : "—"}
            sub={kpis ? `${kpis.activePctOfTotal}% of total` : ""}
            subClass="pos"
          />
          <Kpi
            variant="purple"
            icon={<DollarSign size={18} />}
            label="MRR (Monthly Recurring)"
            value={bankRecurring?.mrr != null ? (Number(bankRecurring.mrr) === 0 ? "$0" : usd(bankRecurring.mrr)) : "—"}
            sub={bankRecurring ? "CRM bank subscriptions · all accounts" : "Recurring data unavailable"}
          />
          <Kpi
            variant="amber"
            icon={<TrendingUp size={18} />}
            label="ARR (Annual Recurring)"
            value={bankRecurring?.arr != null ? (Number(bankRecurring.arr) === 0 ? "$0" : usd(bankRecurring.arr)) : "—"}
            sub={bankRecurring ? "CRM bank subscriptions · all accounts" : "Recurring data unavailable"}
          />
          <Kpi
            variant="teal"
            icon={<Percent size={18} />}
            label="Conversion Rate"
            value={kpis ? `${kpis.conversionRate}%` : "—"}
            sub="Registered → Paid"
          />
        </div>
        <div className="cxc-final-toolbar">
          <div className="cxc-search"><Search size={15}/><input value={filters.q} onChange={e=>setFilter("q",e.target.value)} placeholder="Search by name, email or company"/></div>
          <div className="cxc-final-filter" ref={filterRef}>
            <button className="cxc-btn" aria-expanded={!!draftFilters} onClick={()=>setDraftFilters(draftFilters?null:{...filters})}><Filter size={15}/> Filters <ChevronDown size={15}/></button>
            {draftFilters && <form className="cxc-final-pop" onSubmit={e=>{e.preventDefault();setFilters(f=>({...draftFilters,q:f.q}));setPage(1);setSelected(new Set());setDraftFilters(null);}}>
              {[["billing","Billing Cycle",[["all","All"],["monthly","Monthly"],["annual","Yearly"]]],["paymentStatus","Status",[["all","All"],["active","Active"],["canceled","Canceled"]]],["language","Language",[["all","All"],["en","English"],["es","Spanish"],["pt","Portuguese"]]],["source","Source",[["all","All"],...sourceOpts.map(x=>typeof x==="string"?x:x.key||x.name).filter(Boolean).map(x=>[x,x])]]].map(([key,label,opts])=><label key={key}>{label}<select className="cxc-select" value={draftFilters[key]} onChange={e=>setDraftFilters(f=>({...f,[key]:e.target.value}))}>{opts.map(([v,l])=><option key={v} value={v}>{l}</option>)}</select></label>)}
              <div>Country<CountryMultiSelect options={countryOpts} value={draftFilters.country==="all"?[]:draftFilters.country.split(",")} onChange={codes=>setDraftFilters(f=>({...f,country:codes.join(",")||"all"}))}/></div>
              <div className="cxc-final-dates"><strong>Registration Date</strong>{["from","to"].map(k=><label key={k}>{k==="from"?"From":"To"}<input className="cxc-input" type="date" value={draftFilters[k]} onChange={e=>setDraftFilters(f=>({...f,[k]:e.target.value}))}/></label>)}</div>
              <button type="button" className="cxc-btn" onClick={()=>setDraftFilters(f=>({...f,billing:"all",paymentStatus:"all",language:"all",country:"all",source:"all",from:"",to:""}))}>Clear filters</button><button className="cxc-btn cxc-btn-primary" type="submit">Apply filters</button>
            </form>}
          </div>
          <div className="cxc-final-email">
            <button type="button" className="cxc-btn" onClick={async()=>{if(selected.size!==1){setShowDirectEmail(true);return;}try{const id=[...selected][0];const c=rows.find(r=>r.id===id)||(await getCustomerDetail(id)).customer;if(!c?.email)throw new Error("Customer email unavailable");setTemplateEmailFor(c);}catch(e){alert(e.message||"Could not load customer.");}}}><Mail size={15}/> Send Email</button>
            <div className="cxc-menu-wrap"><button type="button" className="cxc-btn" aria-expanded={bulkMenu} onClick={()=>setBulkMenu(v=>!v)}><Mail size={15}/> Bulk Email ({selected.size}) <ChevronDown size={14}/></button>
              <Menu open={bulkMenu} onClose={()=>setBulkMenu(false)} className="down up-right"><button type="button" className="cxc-menu-item" disabled={!selected.size} onClick={openBulkEmail}>Email selected ({selected.size})</button><button type="button" className="cxc-menu-item" disabled={!rows.length} onClick={()=>{setBulkMenu(false);setBulkEmailFor(rows.map(r=>({id:r.id})));}}>Email current page ({rows.length})</button><button type="button" className="cxc-menu-item" disabled={selectingAll||!total} onClick={async()=>{setBulkMenu(false);setSelectingAll(true);try{const res=await getCustomerIds({...filters,tab});if(!res?.ids?.length)throw new Error("No matching customers");if(res.capped&&!window.confirm(`Selection capped at ${res.ids.length} customers. Continue to review?`))return;setBulkEmailFor(res.ids.map(id=>({id})));}catch(e){alert(e.message||"Could not load recipients.");}finally{setSelectingAll(false);}}}>Email all matching ({total})</button></Menu>
            </div>
          </div>
          <div className="cxc-header-actions">
            <button className="cxc-btn" onClick={onExport}>
              <Download size={15} /> Export CSV
            </button>
            <label className="cxc-btn" style={{ cursor: "pointer" }}>
              <Upload size={15} />{" "}
              {importing ? "Importing…" : "Import Customers"}
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={onImportFile}
                disabled={importing}
                style={{ display: "none" }}
              />
            </label>
            <button
              className="cxc-btn cxc-btn-primary"
              onClick={() => setShowAdd(true)}
            >
              <Plus size={15} /> Add Customer
            </button>
          </div>
        </div>
        {selected.size>0 && <div className="cxc-selection-bar" role="status"><span>{selected.size} selected</span><button className="cxc-final-link" disabled={selectingAll || bulkDeleting} onClick={selectAllMatching}>{selectingAll?"Selecting…":`Select all ${total} matching customers`}</button><button type="button" className="cxc-final-link" disabled={bulkDeleting || selectingAll} onClick={clearSelection}>Clear selection</button><button type="button" className="cxc-btn cxc-bulk-delete" disabled={bulkDeleting || selectingAll || loading} onClick={deleteSelectedCustomers}><Trash2 size={15}/>{bulkDeleting ? `Deleting ${bulkProgress.done}/${bulkProgress.total}…` : `Delete selected (${selected.size})`}</button></div>}
        {bulkDeleting && <div role="status">Deleting {bulkProgress.done} of {bulkProgress.total} customers…</div>}
        <div className="cxc-final-table">
          <div className="cxc-table-wrap"><table className="cxc-table cxc-subscriptions-table"><colgroup>{["check","customer","source","subscription","status","country","registered","active"].map(k=><col key={k} className={`cxc-col-${k}`}/>)}</colgroup><thead><tr><th><input aria-label="Select page" type="checkbox" checked={allChecked} disabled={bulkDeleting || selectingAll} onChange={toggleAll}/></th>{["Customer","Source","Subscription","Status","Country","Registered","Last Active"].map(t=><th key={t}>{t}</th>)}</tr></thead><tbody>
            {loading?<tr><td colSpan={8}>Loading…</td></tr>:!rows.length?<tr><td colSpan={8}>No customers match these filters.</td></tr>:rows.map(r=><Fragment key={r.id}><tr><td><input aria-label={`Select ${r.email}`} type="checkbox" checked={selected.has(r.id)} disabled={bulkDeleting || selectingAll} onChange={()=>toggleSelect(r.id)}/></td><td><button className="cxc-final-customer" aria-expanded={detail.id===r.id} onClick={()=>setDetail({id:detail.id===r.id?null:r.id})}>{detail.id===r.id?<ChevronDown size={16}/>:<ChevronRight size={16}/>}<span className="cxc-final-avatar">{(r.name||r.email||"?").slice(0,2).toUpperCase()}</span><span><strong>{r.name||"—"}</strong><small>{r.email}</small></span></button></td><td>{r.original_platform||"Unknown"}</td><td>{recurringLabel(r)}</td><td>{getCustomerStatusLabel(r,r.status)}</td><td><CountryCell code={r.country} state={r.state}/></td>{[r.registered_at||r.created_at,r.last_seen_at].map((d,i)=><td key={i}>{fmtDate(d)}<div className="cxc-sub-date">{fmtTime(d)}</div></td>)}</tr>{detail.id===r.id&&<tr><td colSpan={8} className="cxc-final-detail-cell"><InlineCustomer key={r.id} row={r} onChanged={load}/></td></tr>}</Fragment>)}
          </tbody></table></div>
          {/* Pagination */}
          <div className="cxc-pagination">
            <div className="cxc-page-info">
              {total
                ? `Showing ${(page - 1) * rowsPerPage + 1} to ${Math.min(page * rowsPerPage, total)} of ${total.toLocaleString()} customers`
                : "No customers"}
            </div>
            <div className="cxc-pages">
              <button
                className="cxc-page-btn"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                «
              </button>
              {pageList().map((n, i) =>
                n === "…" ? (
                  <span
                    key={`e${i}`}
                    className="cxc-muted"
                    style={{ padding: "0 4px" }}
                  >
                    …
                  </span>
                ) : (
                  <button
                    key={n}
                    className={`cxc-page-btn ${n === page ? "active" : ""}`}
                    onClick={() => setPage(n)}
                  >
                    {n}
                  </button>
                ),
              )}
              <button
                className="cxc-page-btn"
                disabled={page >= totalPages}
                onClick={() => setPage(page + 1)}
              >
                »
              </button>
            </div>
            <div className="cxc-rows">
              Rows per page:
              <select
                className="cxc-select"
                value={rowsPerPage}
                onChange={(e) => {
                  setRowsPerPage(Number(e.target.value));
                  setPage(1);
                }}
              >
                {[10, 20, 50, 100, 200, 500, 1000].map((n) => (
                  <option key={n} value={n}>
                    {n.toLocaleString()}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </div>
      {/* end cxc-scale */}

      {showAdd && (
        <AddCustomerModal onClose={() => setShowAdd(false)} onSuccess={load} />
      )}
      {sendEmailFor && (
        <SendEmailModal
          customer={sendEmailFor}
          onClose={() => setSendEmailFor(null)}
        />
      )}
      {templateEmailFor && (
        <SendTemplateEmailModal
          customer={templateEmailFor}
          onClose={() => setTemplateEmailFor(null)}
        />
      )}
      {changePlanFor && (
        <ChangePlanModal
          customer={changePlanFor}
          onClose={() => setChangePlanFor(null)}
          onSuccess={load}
        />
      )}
      {showPlans && <ManagePlansModal onClose={() => setShowPlans(false)} />}
      {showDirectEmail && <DirectEmailModal onClose={() => setShowDirectEmail(false)} />}
      {bulkEmailFor && (
        <BulkEmailModal
          recipients={bulkEmailFor}
          onClose={() => setBulkEmailFor(null)}
        />
      )}
      {showAudit && <EmailAuditModal onClose={() => setShowAudit(false)} />}
    </div>
  );
}

function recurringLabel(r) {
  if (!r || !["active","past_due","canceled"].includes(r.status) || !Number(r.recurring_amount)) return "—";
  return `${usd(r.recurring_amount)}/${["annual","yearly"].includes(r.billing_cycle||r.billing)?"yr":"mo"}`;
}
function InlineCustomer({row,onChanged}) {
  const [data,setData]=useState(null),[error,setError]=useState(""),[loading,setLoading]=useState(true),[panels,setPanels]=useState({}),[order,setOrder]=useState(null),[busy,setBusy]=useState(false),[form,setForm]=useState({});
  const reload=useCallback(async()=>{setError("");setLoading(true);try{const d=await getCustomerDetail(row.id);setData(d);setForm({name:d.customer?.name||"",phone:d.customer?.phone||"",email:d.customer?.email||"",company:d.customer?.company||""});}catch(e){setError(e.message||"Unable to load customer");}finally{setLoading(false);}},[row.id]);
  useEffect(()=>{reload();},[reload]);
  const [reviewNotes,setReviewNotes]=useState({});
  const [reviewResult,setReviewResult]=useState("");
  const [refunds,setRefunds]=useState({});
  const [refundOpen,setRefundOpen]=useState(null);
  const [paymentChoice,setPaymentChoice]=useState("card");
  const [cardOrder,setCardOrder]=useState(null);
  const togglePanel = key => !busy && setPanels(prev=>({...prev,[key]:!prev[key]}));
  const c=data?.customer||row, sub=data?.subscription;
  const payments=Array.isArray(data?.bankPayments)?data.bankPayments:[];
  const cardPayments=Array.isArray(data?.payments)?data.payments.filter(p=>p.transaction_id && !payments.some(b=>b.id===p.id||b.reference===p.transaction_id||b.bank_transaction_reference===p.transaction_id)):[];
  const card=data?.cardPaymentMethod;
  const maskedCard=card && /^[0-9]{4}$/.test(String(card.last4)) ? `${card.brand||"Card"} •••• ${card.last4}` : "No card on file";
  const statusLabel={awaiting_transfer:"Awaiting transfer",pending_review:"Pending review",verified:"Paid",approved:"Paid",rejected:"Rejected"};
  const act=async fn=>{if(busy)return;setBusy(true);setError("");try{await fn();await reload();onChanged();}catch(e){setError(e.message||"Action failed");}finally{setBusy(false);}};
  return <div className="cxc-final-detail">{error&&<div role="alert" className="cxc-error">{error} <button className="cxc-final-link" onClick={reload}>Retry</button></div>}<div className="cxc-final-columns">
    <section><strong>Contact</strong><a href={`mailto:${c.email}`}>{c.email}</a>{c.phone&&<span>{c.phone}</span>}<button type="button" className={`cxc-btn cxc-inline-trigger ${panels.edit?"is-active":""}`} aria-expanded={!!panels.edit} disabled={busy} onClick={()=>togglePanel("edit")}>Edit Customer</button></section>
    <section><strong>Subscription</strong><span>{recurringLabel(c)==="—"?"No active subscription":`${sub?.plan||c.plan_label||"Subscription"}, ${recurringLabel(c)}`}</span><span>Next billing {fmtDate(sub?.nextBillingDate||c.next_billing)}, {c.seats_used??"—"} user(s), {c.workspace_count??"—"} workspace(s)</span><div className="cxc-inline-trigger-row"><button type="button" className={`cxc-btn cxc-inline-trigger ${panels.payment?"is-active":""}`} aria-expanded={!!panels.payment} disabled={busy} onClick={()=>togglePanel("payment")}>Update Payment</button><button type="button" className={`cxc-btn cxc-inline-trigger ${panels.team?"is-active":""}`} aria-expanded={!!panels.team} disabled={busy} onClick={()=>togglePanel("team")}>Manage Users</button></div></section>
    <section><strong>Orders &amp; Payments</strong><DatafastAdminPayments key={row.id} customerId={row.id}/>{loading&&<span>Loading payments…</span>}{!loading&&data&&!Array.isArray(data.payments)&&<span role="alert">Card payment history unavailable.</span>}{!loading&&Array.isArray(data?.payments)&&Array.isArray(data?.bankPayments)&&!cardPayments.length&&!payments.length&&<span>No recorded payments.</span>}{cardPayments.map(p=>{const paid=["paid","completed","succeeded"].includes(String(p.status).toLowerCase());return <div className="cxc-final-order cxc-card-order" key={`card-${p.id}`}><div className="cxc-card-order-line"><button type="button" className="cxc-final-link" aria-expanded={cardOrder===p.id} onClick={()=>setCardOrder(cardOrder===p.id?null:p.id)}>{cardOrder===p.id?"⌄":"›"} Order #{p.id}</button><span>{fmtDate(p.payment_date||p.created_at)}</span><span>{Number.isFinite(Number(p.amount))&&p.amount!=null?`${p.currency||""} ${Number(p.amount).toFixed(2)}`:"—"}</span><span className={`cxc-badge ${paid?"active":"registered"}`}>{paid?"Paid":p.status}</span>{paid&&<button type="button" className="cxc-final-link" disabled title="Merchant account integration required">Refund</button>}</div>{cardOrder===p.id&&<div className="cxc-card-order-detail">Transaction: {p.transaction_id}<br/>Provider payment record · Merchant integration required for card refunds.</div>}</div>})}{!loading&&data&&!Array.isArray(data.bankPayments)&&<span role="alert">Bank payment history unavailable. Deploy the updated backend.</span>}{payments.map(p=>{const key=`${p.source}-${p.id}`;return <div className="cxc-final-order" key={`${p.source}-${p.id}`}><div><button className="cxc-final-link" onClick={()=>setOrder(order===p.id?null:p.id)}>{order===p.id?"⌄":"›"} {p.reference}</button><span>{fmtDate(p.created_at)} · {usd(Number(p.amount_cents)/100)} {p.currency}</span><span className={`cxc-badge ${["verified","approved"].includes(p.status)?"active":"registered"}`}>{statusLabel[p.status]||p.status}</span>{p.source==="crm"&&p.status==="verified"&&Number(p.remaining_cents??p.amount_cents)>0&&<button className="cxc-final-link" onClick={()=>setRefundOpen(refundOpen===key?null:key)}>Refund</button>}</div>{order===p.id&&<div>Method: Bank transfer<br/>Product: {p.plan_key}<br/>Bank reference: {p.bank_transaction_reference||"—"}<br/>Reviewed: {fmtDate(p.reviewed_at)}<br/>Review note: {p.review_note||"—"}</div>}{p.source==="crm"&&p.status==="verified"&&Number(p.remaining_cents??p.amount_cents)>0&&refundOpen===key&&<div className="cxc-design-refund"><strong>{p.reference}</strong><span>Refundable {usd(Number(p.remaining_cents??p.amount_cents)/100)}</span><div className="cxc-refund-switch">{["full","partial"].map(type=><button key={type} className={`cxc-btn ${(refunds[key]?.type||"full")===type?"cxc-btn-primary":""}`} onClick={()=>setRefunds(v=>({...v,[key]:{...v[key],type}}))}>{type==="full"?"Full refund":"Partial refund"}</button>)}</div>{refunds[key]?.type!=="partial"&&<label className="cxc-refund-amount">USD amount<input readOnly value={(Number(p.remaining_cents??p.amount_cents)/100).toFixed(2)}/></label>}{refunds[key]?.type==="partial"&&<label className="cxc-refund-amount">USD amount<input type="number" min="0.01" step="0.01" max={Number(p.remaining_cents??p.amount_cents)/100} value={refunds[key]?.amount||""} onChange={e=>setRefunds(v=>({...v,[key]:{...v[key],amount:e.target.value}}))}/></label>}<label className="cxc-refund-reference">Refund bank reference<input value={refunds[key]?.bankReference||""} onChange={e=>setRefunds(v=>({...v,[key]:{...v[key],bankReference:e.target.value}}))}/></label><label>Reason<input value={refunds[key]?.reason||""} onChange={e=>setRefunds(v=>({...v,[key]:{...v[key],reason:e.target.value}}))}/></label><div className="cxc-inline-footer"><button className="cxc-btn" disabled={busy} onClick={()=>setRefundOpen(null)}>Cancel</button><button className="cxc-btn cxc-refund-confirm" disabled={busy} onClick={()=>act(async()=>{const f=refunds[key]||{};const type=f.type||"full";const amountCents=Math.round(Number(f.amount)*100);if(!f.reason?.trim()||!f.bankReference?.trim()||(type==="partial"&&(!Number.isSafeInteger(amountCents)||amountCents<=0||amountCents>Number(p.remaining_cents??p.amount_cents))))throw new Error("Enter valid refund details");if(!window.confirm("Confirm that the refund has already been sent through the bank. This only records it."))return;const r=await apiClient.request(`/ecuador/bank-checkout/admin/${encodeURIComponent(p.id)}/refund`,{method:"POST",body:JSON.stringify({type,amountCents,reason:f.reason,bankReference:f.bankReference})});setReviewResult(r.entitlementReconciliationRequired?"Refund recorded. Review member access and entitlement manually.":"Refund recorded.");setRefunds(v=>({...v,[key]:{}}));setRefundOpen(null);})}>Confirm refund</button></div></div>}</div>})}</section></div>
  {reviewResult&&<p role="status">{reviewResult}</p>}<div className="cxc-inline-actions cxc-design-panels">{panels.edit&&<form className="cxc-final-form cxc-inline-edit" onSubmit={e=>{e.preventDefault();act(async()=>{await updateCustomerInfo(row.id,form);setPanels(p=>({...p,edit:false}));});}}><strong>Edit Customer</strong><label><span>Name <span className="cxc-required">*</span></span><input required className="cxc-input" value={form.name||""} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>Company<input className="cxc-input" value={form.company||""} onChange={e=>setForm({...form,company:e.target.value})}/></label><label><span>Email <span className="cxc-required">*</span></span><input required type="email" className="cxc-input" value={form.email||""} onChange={e=>setForm({...form,email:e.target.value})}/></label><label>Phone<input placeholder="Optional" className="cxc-input" value={form.phone||""} onChange={e=>setForm({...form,phone:e.target.value})}/></label><div className="cxc-inline-footer"><button type="button" disabled={busy} className="cxc-btn" onClick={()=>togglePanel("edit")}>Cancel</button><button disabled={busy} className="cxc-btn cxc-btn-primary">Save Changes</button></div></form>}
  {panels.payment&&<div className="cxc-final-form cxc-inline-payment"><strong>Update Payment</strong><label className="cxc-payment-method">Current payment method<div className="cxc-method-picker"><strong className="cxc-method-brand" aria-hidden="true">{paymentChoice==="bank"?"BANK":maskedCard!=="No card on file"?String(card?.brand||"CARD").toUpperCase():"CARD"}</strong><select className="cxc-input" aria-label="Payment method" value={paymentChoice} onChange={e=>setPaymentChoice(e.target.value)}><option value="card">{maskedCard!=="No card on file"?maskedCard:"Credit Card — No card on file"}</option><option value="bank">Bank Transfer (Ecuador)</option></select></div></label>{paymentChoice==="card"?<div className="cxc-card-update"><button type="button" className="cxc-btn cxc-btn-primary" disabled title="Merchant account integration required">Send Secure Update Link</button><small>Merchant account not connected.</small></div>:<><p>Verify the actual funds received before approval.</p>

    {loading?<p>Loading transfers…</p>:!Array.isArray(data?.bankPayments)?<p>Payment history unavailable.</p>:!payments.length?<p>No recorded bank transfers.</p>:payments.map(p=>{
      const key=`${p.source}-${p.id}`;
      const note=reviewNotes[key]||"";
      const canReview=p.status==="pending_review"&&["crm","marketplace"].includes(p.source);
      const review=approve=>act(async()=>{
        if(!note.trim())throw new Error("Enter a review note.");
        if(!window.confirm(approve?"Confirm that funds have been received and approve this transfer?":"Reject this bank transfer?"))return;
        setReviewResult("");
        const id=encodeURIComponent(p.id);
        const path=p.source==="crm"?`/ecuador/bank-checkout/admin/${id}/review`:`/admin/marketplace/bank-transfers/${id}/review`;
        const result=await apiClient.request(path,{method:"POST",body:JSON.stringify({approve,note:note.trim()})});
        setReviewResult(result?.setupPending?"Payment verified; workspace setup pending.":approve?"Transfer approved. Check the refreshed subscription status.":"Transfer rejected.");
        setReviewNotes(prev=>({...prev,[key]:""}));
      });
      return <div className="cxc-final-order" key={key}><strong>{p.reference}</strong><span>{usd(Number(p.amount_cents)/100)} {p.currency} · {statusLabel[p.status]||p.status}</span><span>Bank reference: {p.bank_transaction_reference||"—"}</span>{canReview&&<><label>Review note<textarea className="cxc-input" maxLength={1000} value={note} onChange={e=>setReviewNotes(prev=>({...prev,[key]:e.target.value}))}/></label><div><button type="button" className="cxc-btn" disabled={busy||!note.trim()} onClick={()=>review(false)}>Reject</button> <button type="button" className="cxc-btn cxc-btn-primary" disabled={busy||!note.trim()||!p.bank_transaction_reference} onClick={()=>review(true)}>Approve &amp; activate</button></div></>}</div>;
    })}</>}<div className="cxc-inline-footer cxc-payment-cancel"><button type="button" className="cxc-btn" disabled={busy} onClick={()=>togglePanel("payment")}>Cancel</button></div></div>}
  {panels.team&&<div className="cxc-final-form cxc-inline-team"><strong>Manage Users</strong><TeamSeatsPanel customerId={row.id} recurring={recurringLabel(c)} onClose={()=>togglePanel("team")}/></div>}</div></div>;
}

function ChangePlanModal({ customer, onClose, onSuccess }) {
  const [plan, setPlan] = useState(
    customer?.plan_id && customer.plan_id !== "unselected"
      ? customer.plan_id
      : "free",
  );
  const [cycle, setCycle] = useState(
    customer?.billing === "annual" ? "annual" : "monthly",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setSaving(true);
    setError("");
    try {
      await changeCustomerPlan(customer.id, { plan, billingCycle: cycle });
      onSuccess && onSuccess();
      onClose();
    } catch (e) {
      setError(e?.message || "Could not change plan.");
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="cxc-modal-overlay" onClick={onClose}>
      <div
        className="cxc-modal cxc-theme-modal cxc-change-plan-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cxc-modal-head">
          <h3 className="cxc-modal-title">Change Plan</h3>
          <button className="cxc-drawer-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="cxc-note" style={{ marginBottom: 12 }}>
          {customer.name || customer.email}
        </div>
        <div className="cxc-field">
          <label>Plan</label>
          <select
            className="cxc-input"
            value={plan}
            onChange={(e) => setPlan(e.target.value)}
          >
            {PLAN_OPTIONS.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
        <div className="cxc-field">
          <label>Billing cycle</label>
          <select
            className="cxc-input"
            value={cycle}
            onChange={(e) => setCycle(e.target.value)}
            disabled={plan === "free"}
          >
            <option value="monthly">Monthly</option>
            <option value="annual">Annual</option>
          </select>
        </div>
        {error && <div className="cxc-error">{error}</div>}
        <div className="cxc-note">
          Updates the account configuration. For a live Paddle subscriber the
          billing change in Paddle is a separate step.
        </div>
        <div className="cxc-modal-foot">
          <button className="cxc-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="cxc-btn cxc-btn-primary"
            onClick={submit}
            disabled={saving}
          >
            {saving ? "Saving…" : "Change Plan"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AddCustomerModal({ onClose, onSuccess }) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    language: "en",
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dialogRef = useRef(null);
  const submittingRef = useRef(false);
  const emailValid = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email.trim());
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  const close = () => {
    if (!submittingRef.current) onClose();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (submittingRef.current || !emailValid) return;
    submittingRef.current = true;
    setSaving(true);
    setError("");
    try {
      // No plan is assigned here. The existing admin API treats an omitted
      // plan as a registered customer with no selected plan.
      await createCustomer({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.trim(),
        language: form.language,
      });
      onSuccess && onSuccess();
      onClose();
    } catch (e) {
      setError(e?.message || "Could not add the customer.");
    } finally {
      submittingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      className="cxc-admin-add-customer"
      aria-labelledby="cxc-admin-add-customer-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX < rect.left || event.clientX > rect.right ||
            event.clientY < rect.top || event.clientY > rect.bottom) close();
      }}
    >
      <form onSubmit={submit} aria-busy={saving}>
        <div className="cxc-admin-add-head">
          <h3 id="cxc-admin-add-customer-title">Add Customer</h3>
          <button type="button" className="cxc-admin-add-close" onClick={close} disabled={saving} aria-label="Close">
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <div className="cxc-admin-add-fields">
          <label>
            Full name
            <input name="name" autoComplete="name" maxLength={200}
              value={form.name} onChange={(e) => set("name", e.target.value)} disabled={saving} />
          </label>
          <label>
            Email address
            <input name="email" type="email" autoComplete="email" required
              value={form.email} onChange={(e) => set("email", e.target.value)} disabled={saving} />
          </label>
          <label>
            Phone
            <input name="phone" type="tel" autoComplete="tel" maxLength={40}
              value={form.phone} onChange={(e) => set("phone", e.target.value)} disabled={saving} />
          </label>
          <label>
            Language
            <select name="language" value={form.language}
              onChange={(e) => set("language", e.target.value)} disabled={saving}>
              <option value="en">English</option>
              <option value="es">Spanish</option>
              <option value="pt">Portuguese</option>
            </select>
          </label>
        </div>
        {error && <div className="cxc-admin-add-error" role="alert">{error}</div>}
        <div className="cxc-admin-add-foot">
          <button type="button" className="cxc-admin-add-cancel" onClick={close} disabled={saving}>
            Cancel
          </button>
          <button type="submit" className="cxc-admin-add-submit" disabled={saving || !emailValid}>
            {saving ? "Adding…" : "Add Customer"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

function TeamSeatsPanel({ customerId, onClose, recurring = "—" }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [add, setAdd] = useState({
    open: false,
    email: "",
    name: "",
    role: "agent",
  });
  const ROLES = ["admin", "manager", "agent", "viewer"];

  const load = useCallback(() => {
    setLoading(true);
    getCustomerTeam(customerId)
      .then((d) => {
        setData(d?.data ?? d);
        setErr("");
      })
      .catch((e) => setErr(e?.message || "Could not load the team."))
      .finally(() => setLoading(false));
  }, [customerId]);
  useEffect(() => {
    load();
  }, [load]);

  const act = async (fn, confirmMsg) => {
    if (confirmMsg && !window.confirm(confirmMsg)) return;
    setBusy(true);
    setErr("");
    try {
      await fn();
      load();
    } catch (e) {
      setErr(e?.message || "Action failed.");
    } finally { setBusy(false); }
  };
  const submitAdd = async () => {
    if (Number(data?.seats?.available||0)<=0) {setErr("An approved seat is required.");return;}
    if (!add.email.trim()) {
      setErr("Enter an email address.");
      return;
    }
    await act(async () => {
      await addCustomerTeamMember(customerId, {
        email: add.email,
        name: add.name,
        role: add.role,
      });
      setAdd({ open: false, email: "", name: "", role: "agent" });
    });
  };

  if (loading)
    return (
      <section className="cxc-cust-block cxc-reference-team">
        <div className="cxc-muted" style={{ fontSize: 13 }}>
          Loading team…
        </div>{onClose&&<button type="button" className="cxc-btn" onClick={onClose}>Close</button>}
      </section>
    );

  const seats = data?.seats || { limit: 0, used: 0, available: 0 };
  const members = data?.members || [];

  return (
    <>
      <div className="cxc-inline-seat-note">{seats.used} / {seats.limit} seats used · {seats.available} available</div>
      <section className="cxc-cust-block cxc-reference-team">
        {err && (
          <div className="cxc-error" style={{ marginBottom: 10 }}>
            {err}
          </div>
        )}
        {seats.available <= 0 && <p className="cxc-muted">Additional seats require confirmed payment before adding users.</p>}
        <div className="cxc-table-wrap">
          <table className={`cxc-table cxc-team-table ${members.every(m=>m.isOwner)?"cxc-owner-only":""}`}>
            <thead>
              <tr>
                <th>User</th>
                <th>Email</th>
                <th>Role</th>
                <th>Seat</th>
                <th>Status</th>
                <th>Last Active</th>
                <th>Joined</th>
                <th className="cxc-member-actions" style={{ textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {members.length === 0 && (
                <tr>
                  <td colSpan={8} className="cxc-muted" style={{ padding: 16 }}>
                    No team members yet.
                  </td>
                </tr>
              )}
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <div className="cxc-cust-name">
                      {m.name || "—"}

                    </div>
                    </td>
                  <td className="cxc-reference-email">{m.email}</td>
                  <td>
                    {m.isOwner ? (
                      <span className="cxc-reference-owner">Owner</span>
                    ) : (
                      <select
                        className="cxc-select"
                        value={m.role}
                        disabled={busy}
                        onChange={(e) =>
                          act(() =>
                            changeCustomerMemberRole(
                              customerId,
                              m.id,
                              e.target.value,
                            ),
                          )
                        }
                      >
                        {ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    )}
                  </td>
                  <td>
                    {m.isOwner ? (
                      <span className="cxc-badge active">Seat</span>
                    ) : (
                      <button
                        className={`cxc-btn cxc-btn-sm ${m.seatAssigned ? "" : "cxc-btn-ghost"}`}
                        disabled={busy}
                        onClick={() =>
                          act(() =>
                            setCustomerMemberSeat(
                              customerId,
                              m.id,
                              !m.seatAssigned,
                            ),
                          )
                        }
                      >
                        {m.seatAssigned ? "Remove seat" : "Assign seat"}
                      </button>
                    )}
                  </td>
                  <td>
                    <span
                      className={`cxc-badge ${m.status === "active" ? "active" : ""}`}
                    >
                      {m.status
                        ? m.status.charAt(0).toUpperCase() + m.status.slice(1)
                        : "—"}
                    </span>
                  </td>
                  <td>{m.lastActive ? fmtDate(m.lastActive) : "—"}</td>
                  <td>{m.joinedAt ? fmtDate(m.joinedAt) : "—"}</td>
                  <td style={{ textAlign: "right" }}>
                    {!m.isOwner && (
                      <div className="cxc-row-actions">
                        <button
                          className="cxc-btn cxc-btn-sm"
                          disabled={busy}
                          onClick={() =>
                            act(
                              () => transferCustomerOwnership(customerId, m.id),
                              `Transfer ownership to ${m.email}? They become the account owner and the current owner becomes an admin.`,
                            )
                          }
                        >
                          Make owner
                        </button>
                        <button
                          className="cxc-btn cxc-btn-sm cxc-btn-danger"
                          disabled={busy}
                          onClick={() =>
                            act(
                              () => removeCustomerTeamMember(customerId, m.id),
                              `Remove ${m.email} from this account?`,
                            )
                          }
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="cxc-reference-add-heading">
          <strong>Add User</strong>
          {!add.open && <div className="cxc-team-action-row">
            {onClose && <button type="button" className="cxc-btn cxc-btn-sm" onClick={onClose}>Close</button>}
            <button type="button" className="cxc-btn cxc-btn-primary cxc-btn-sm" disabled={busy} onClick={()=>setAdd(a=>({...a,open:true}))}><Plus size={13}/> Add User</button>
          </div>}
        </div>
        {add.open && (
          <form className="cxc-add-compact" onSubmit={e=>{e.preventDefault();if(!busy && Number(seats.available)>0) submitAdd();}}>
            <div className="cxc-add-compact-row">
              <input type="email" required aria-label="Email" autoComplete="off" className="cxc-input" value={add.email} onChange={e=>setAdd(a=>({...a,email:e.target.value}))} placeholder="user@company.com" disabled={busy}/>
              <select aria-label="Role" className="cxc-input" value={add.role} onChange={e=>setAdd(a=>({...a,role:e.target.value}))} disabled={busy}>
                {ROLES.map(r=><option key={r} value={r}>{r.charAt(0).toUpperCase()+r.slice(1)}</option>)}
              </select>
              <span className="cxc-add-price">{recurring === "—" ? "No active plan" : Number(seats.available)>0 ? `${recurring} → ${recurring}` : `${recurring} → Quote required`}</span>
            </div>
            <details className="cxc-add-name"><summary>Full name (optional)</summary><input aria-label="Full name" className="cxc-input" value={add.name} onChange={e=>setAdd(a=>({...a,name:e.target.value}))} placeholder="Full name" disabled={busy}/></details>
            <div className="cxc-add-compact-actions">
              <button type="button" className="cxc-btn" disabled={busy} onClick={()=>setAdd({open:false,email:"",name:"",role:"agent"})}>Cancel</button>
              <button type="submit" className="cxc-btn cxc-btn-primary" disabled={busy || !(Number(seats.available)>0)}>{busy ? "Adding…" : "Confirm Add User"}</button>
            </div>
          </form>
        )}

      </section>
    </>
  );
}

function SendEmailModal({ customer, onClose }) {
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const submit = async () => {
    if (!subject.trim()) {
      setError("Please enter a subject.");
      return;
    }
    if (!message.trim()) {
      setError("Please enter a message.");
      return;
    }
    setSending(true);
    setError("");
    try {
      await sendCustomerEmail(customer.id, { subject, message });
      setSent(true);
      setTimeout(onClose, 900);
    } catch (e) {
      setError(e?.message || "Could not send the email.");
    } finally {
      setSending(false);
    }
  };
  return (
    <div className="cxc-modal-overlay" onClick={onClose}>
      <div
        className="cxc-modal cxc-theme-modal cxc-send-email-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="cxc-modal-head">
          <h3 className="cxc-modal-title">Send Email</h3>
          <button className="cxc-drawer-close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="cxc-field">
          <label>To</label>
          <input className="cxc-input" value={customer.email} disabled />
        </div>
        <div className="cxc-field">
          <label>Subject</label>
          <input
            className="cxc-input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="Subject"
          />
        </div>
        <div className="cxc-field">
          <label>Message</label>
          <textarea
            className="cxc-input"
            rows={8}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Write your message…"
            style={{ resize: "vertical" }}
          />
        </div>
        {error && <div className="cxc-error">{error}</div>}
        {sent && (
          <div style={{ color: "#15803d", fontSize: 13, fontWeight: 600 }}>
            Email sent.
          </div>
        )}
        <div className="cxc-note">
          Sends through your SendGrid integration from the platform sender
          address.
        </div>
        <div className="cxc-modal-foot">
          <button className="cxc-btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="cxc-btn cxc-btn-primary"
            onClick={submit}
            disabled={sending || sent}
          >
            {sending ? "Sending…" : "Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
}

const LANG_LABEL = { en: "English", es: "Spanish", pt: "Portuguese" };
const newIdemKey = () =>
  (typeof window !== "undefined" && window.crypto?.randomUUID?.()) ||
  `k-${Date.now()}-${Math.random().toString(16).slice(2)}`;

// Manual per-customer template sender: pick an approved template, auto-selects the
// customer's language + first name, preview, then send ONE email through the same
// production SendGrid pipeline. Guards against accidental double sends.
// Unified Send Email composer: the admin picks EITHER an approved template
// (auto language + first name + live preview) OR "Write my own email" (a
// free-form subject + message). Both send through the same SendGrid pipeline
// and are logged as a manual send that never affects the automatic onboarding.
const CUSTOM_EMAIL = "__custom__";
function SendTemplateEmailModal({ customer, onClose }) {
  const [catalog, setCatalog] = useState([]);
  const [template, setTemplate] = useState("");
  const [subject, setSubject] = useState("");
  const [message, setMessage] = useState("");
  // Composer state for "Write my own email" (own text + uploaded images + a CTA).
  const [customCompose, setCustomCompose] = useState({ subject: "", html: "", previewHtml: "", valid: false });
  const [preview, setPreview] = useState(null);
  const [loadingCat, setLoadingCat] = useState(true);
  const [loadingPrev, setLoadingPrev] = useState(false);
  const [sending, setSending] = useState(false);
  const [result, setResult] = useState(null); // { ok, status, reason, custom }
  const [error, setError] = useState("");
  const [idemKey, setIdemKey] = useState(newIdemKey());

  const isCustom = template === CUSTOM_EMAIL;

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await getEmailTemplateCatalog();
        if (alive) setCatalog(Array.isArray(data) ? data : []);
      } catch {
        if (alive) setError("Could not load the template list.");
      } finally {
        if (alive) setLoadingCat(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Fetch the preview whenever a TEMPLATE is chosen. Selecting "Write my own
  // email" clears the preview and shows the free-form fields instead. A new
  // choice = a fresh idempotency key (so re-choosing is an intentional new
  // send), while a double click on Send reuses the same key and is deduped.
  useEffect(() => {
    setResult(null);
    setError("");
    if (!template || isCustom) {
      setPreview(null);
      return;
    }
    let alive = true;
    setLoadingPrev(true);
    setIdemKey(newIdemKey());
    (async () => {
      try {
        const res = await previewCustomerTemplateEmail(customer.id, template);
        if (!alive) return;
        if (res?.ok) setPreview(res);
        else {
          setPreview(null);
          setError(res?.error || "Could not render this template.");
        }
      } catch (e) {
        if (alive) {
          setPreview(null);
          setError(e?.message || "Could not render this template.");
        }
      } finally {
        if (alive) setLoadingPrev(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [template, isCustom, customer.id]);

  const groups = catalog.reduce((acc, t) => {
    (acc[t.category] = acc[t.category] || []).push(t);
    return acc;
  }, {});

  const submit = async () => {
    if (sending || result?.ok) return;
    setError("");
    // Free-form "write my own email" (composer: text + images + CTA button).
    if (isCustom) {
      if (!customCompose.subject.trim()) {
        setError("Please enter a subject.");
        return;
      }
      if (!customCompose.html.trim()) {
        setError("Add some content (text, an image, or a button) first.");
        return;
      }
      setSending(true);
      try {
        await sendCustomerEmail(customer.id, {
          subject: customCompose.subject,
          html: customCompose.html,
        });
        setResult({ ok: true, to: customer.email, custom: true });
      } catch (e) {
        setError(e?.message || "The email could not be sent.");
      } finally {
        setSending(false);
      }
      return;
    }
    // Approved template.
    if (!template || !preview?.ok) return;
    setSending(true);
    try {
      const res = await sendCustomerTemplateEmail(customer.id, {
        template,
        idempotencyKey: idemKey,
      });
      setResult(res);
      if (!res?.ok && res?.status !== "duplicate") {
        setError(res?.reason || res?.error || "The email could not be sent.");
      }
    } catch (e) {
      setError(e?.message || "The email could not be sent.");
    } finally {
      setSending(false);
    }
  };

  const sentOk = result?.ok;
  const isDup = result?.status === "duplicate";
  const canSend = isCustom
    ? Boolean(customCompose.valid)
    : Boolean(template && preview?.ok && !loadingPrev);

  return (
    <div className="cxc-modal-overlay" onClick={onClose}>
      <div
        className="cxc-modal cxc-theme-modal cxc-send-email-modal"
        onClick={(e) => e.stopPropagation()}
        style={{ width: "min(680px, 94vw)", maxWidth: "94vw" }}
      >
        <div className="cxc-modal-head">
          <h3 className="cxc-modal-title">Send Email</h3>
          <button className="cxc-drawer-close" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="cxc-field">
          <label>To</label>
          <input className="cxc-input" value={customer.email || ""} disabled />
        </div>

        <div className="cxc-field">
          <label>Template — or write your own</label>
          <select
            className="cxc-select"
            value={template}
            onChange={(e) => setTemplate(e.target.value)}
            disabled={loadingCat}
          >
            <option value="">
              {loadingCat ? "Loading templates…" : "Choose…"}
            </option>
            <option value={CUSTOM_EMAIL}>✍️ Write my own email</option>
            {Object.keys(groups).map((cat) => (
              <optgroup key={cat} label={cat}>
                {groups[cat].map((t) => (
                  <option key={t.name} value={t.name}>
                    {t.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {isCustom && (
          <div className="cxc-field">
            <EmailComposer onChange={setCustomCompose} compact />
          </div>
        )}

        {loadingPrev && <div className="cxc-note">Rendering preview…</div>}

        {!isCustom && preview?.ok && (
          <div className="cxc-field">
            <label>Preview</label>
            <div
              style={{
                border: "1px solid var(--cxc-line,#e6e8f0)",
                borderRadius: 8,
                overflow: "hidden",
              }}
            >
              <div
                style={{
                  padding: "10px 12px",
                  fontSize: 12,
                  lineHeight: 1.6,
                  background: "#f8fafc",
                  borderBottom: "1px solid #eef0f4",
                }}
              >
                <div>
                  <b>Customer:</b> {preview.customerName || "—"}
                </div>
                <div>
                  <b>Email:</b> {preview.email}
                </div>
                <div>
                  <b>Template:</b>{" "}
                  {catalog.find((t) => t.name === template)?.label || template}
                </div>
                <div>
                  <b>Language:</b>{" "}
                  {LANG_LABEL[preview.language] || preview.language}{" "}
                  <span style={{ color: "#8a90a0" }}>
                    (from the customer's language)
                  </span>
                </div>
                <div>
                  <b>Subject:</b> {preview.subject}
                </div>
              </div>
              <div style={{ padding: 10 }}>
                <EmailPreview html={preview.html} maxHeight={400} />
              </div>
            </div>
          </div>
        )}

        {error && <div className="cxc-error">{error}</div>}
        {sentOk && (
          <div style={{ color: "#15803d", fontSize: 13, fontWeight: 600 }}>
            {result.custom
              ? `Email sent to ${result.to}.`
              : `Email sent to ${result.to} in ${LANG_LABEL[result.language] || result.language}.`}
          </div>
        )}
        {isDup && (
          <div style={{ color: "#b45309", fontSize: 13, fontWeight: 600 }}>
            {result.reason || "Already sent — duplicate ignored."}
          </div>
        )}

        <div className="cxc-note">
          {isCustom
            ? "Sends your own subject and message to this customer through the SendGrid sender. Logged as a manual send; it does not affect the automatic onboarding emails."
            : "Sends one email in the customer's language using the same production templates and SendGrid sender. Logged as a manual send; it does not affect the automatic onboarding emails."}
        </div>

        <div className="cxc-modal-foot">
          <button className="cxc-btn" onClick={onClose}>
            {sentOk ? "Close" : "Cancel"}
          </button>
          <button
            className="cxc-btn cxc-btn-primary"
            onClick={submit}
            disabled={!canSend || sending || sentOk}
          >
            {sending ? "Sending…" : sentOk ? "Sent" : "Send Email"}
          </button>
        </div>
      </div>
    </div>
  );
}

function ManagePlansModal({ onClose }) {
  return (
    <div className="cxc-modal-overlay" onClick={onClose}>
      <div className="cxc-modal wide" onClick={(e) => e.stopPropagation()}>
        <div className="cxc-modal-head">
          <h3 className="cxc-modal-title">Plan management</h3>
          <button className="cxc-drawer-close" onClick={onClose}>
            ×
          </button>
        </div>
        <PlanConfigEditor />
        <div
          style={{
            margin: "16px 0 8px",
            padding: "8px 12px",
            background: "#fffbeb",
            border: "1px solid #fde68a",
            borderRadius: 8,
            fontSize: 12,
            color: "#92400e",
          }}
        >
          Below are the legacy billing-plan records. The live pricing tiers
          customers check out on are Free, Solo, Business, and Scale.
        </div>
        <AdminPlans />
      </div>
    </div>
  );
}

/* Plan limits & features editor (real enforcement) */
const LIMIT_LABELS = {
  aiConversationsPerMonth: "AI conversations / month",
  automationWorkflows: "Automation workflows",
  integrations: "Integrations",
  whatsappConnections: "WhatsApp connections",
};
const FEATURE_LABELS = {
  crm: "CRM",
  aiAgent: "AI agent",
  automations: "Automations",
  emailSmsMarketing: "Email & SMS marketing",
  calendar: "Calendar",
  reports: "Reports",
  advancedAnalytics: "Advanced analytics",
  teamWorkspace: "Team workspace",
  advancedAutomations: "Advanced automations",
  workflowsSequences: "Workflows & sequences",
  customFields: "Custom fields",
  advancedPermissions: "Advanced permissions",
  whiteLabel: "White label",
  customObjects: "Custom objects",
  aiWhatsapp: "AI on WhatsApp",
  aiBooking: "AI appointment booking",
  aiAppointmentSetter: "AI appointment setter",
  advancedAiAgent: "Advanced AI agent",
  leadGenerator: "Lead Generator",
  premiumIntegrations: "Premium integrations",
};
const flabel = (map, k) => map[k] || k;

function PlanConfigEditor() {
  const [plans, setPlans] = useState([]);
  const [enforced, setEnforced] = useState(["free"]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState(null);
  const load = useCallback(() => {
    setLoading(true);
    getPlanConfig()
      .then((d) => {
        setPlans(d?.plans || []);
        setEnforced(d?.enforcedPlanIds || ["free"]);
      })
      .catch(() => setPlans([]))
      .finally(() => setLoading(false));
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  const update = (pid, patch) =>
    setPlans((prev) =>
      prev.map((p) => (p.id === pid ? { ...p, ...patch } : p)),
    );
  const save = async (p) => {
    setSavingId(p.id);
    try {
      await setPlanConfig(p.id, { limits: p.limits, features: p.features });
      await new Promise((r) => setTimeout(r, 120));
      load();
    } catch (e) {
      alert(e?.message || "Could not save.");
    } finally {
      setSavingId(null);
    }
  };
  const reset = async (p) => {
    if (!window.confirm(`Reset ${p.label} to defaults?`)) return;
    setSavingId(p.id);
    try {
      await resetPlanConfig(p.id);
      load();
    } catch {
      /* ignore */
    } finally {
      setSavingId(null);
    }
  };
  return (
    <div>
      <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>
        Plan limits &amp; features
      </div>
      <div style={{ fontSize: 12, color: "#64748b", marginBottom: 12 }}>
        Controls what the app enforces (usage caps and locked features). Prices
        are set in Paddle and read-only. Only the Free plan is enforced today.
      </div>
      {loading && (
        <div className="cxc-muted" style={{ fontSize: 13 }}>
          Loading…
        </div>
      )}
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        {plans.map((p) => (
          <div
            key={p.id}
            style={{
              flex: "1 1 320px",
              minWidth: 280,
              border: "1px solid #e5e7eb",
              borderRadius: 10,
              padding: 12,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <strong>{p.label}</strong>
              <span style={{ fontSize: 11, color: "#64748b" }}>
                {p.isFree
                  ? "$0"
                  : `$${p.pricing.intro} start · $${p.pricing.monthly}/mo`}
                {enforced.includes(p.id) && (
                  <span
                    style={{
                      marginLeft: 8,
                      background: "#dcfce7",
                      color: "#166534",
                      padding: "1px 6px",
                      borderRadius: 999,
                      fontWeight: 700,
                    }}
                  >
                    enforced
                  </span>
                )}
              </span>
            </div>
            {Object.keys(p.limits || {}).map((k) => (
              <div
                key={k}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  marginBottom: 6,
                }}
              >
                <span style={{ fontSize: 12, color: "#475569" }}>
                  {flabel(LIMIT_LABELS, k)}
                </span>
                <input
                  className="cxc-input"
                  style={{ width: 110 }}
                  type="number"
                  min="0"
                  placeholder="unlimited"
                  value={p.limits[k] == null ? "" : p.limits[k]}
                  onChange={(e) =>
                    update(p.id, {
                      limits: {
                        ...p.limits,
                        [k]:
                          e.target.value === "" ? null : Number(e.target.value),
                      },
                    })
                  }
                />
              </div>
            ))}
            <details>
              <summary
                style={{
                  fontSize: 12,
                  color: "#2563eb",
                  cursor: "pointer",
                  margin: "6px 0",
                }}
              >
                Feature access
              </summary>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 4,
                }}
              >
                {Object.keys(p.features || {}).map((k) => (
                  <label
                    key={k}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 6,
                      fontSize: 12,
                      color: "#475569",
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={!!p.features[k]}
                      onChange={(e) =>
                        update(p.id, {
                          features: { ...p.features, [k]: e.target.checked },
                        })
                      }
                    />
                    {flabel(FEATURE_LABELS, k)}
                  </label>
                ))}
              </div>
            </details>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button
                className="cxc-btn cxc-btn-primary cxc-btn-sm"
                disabled={savingId === p.id}
                onClick={() => save(p)}
              >
                {savingId === p.id ? "Saving…" : "Save"}
              </button>
              {p.overridden && (
                <button
                  className="cxc-btn cxc-btn-sm"
                  disabled={savingId === p.id}
                  onClick={() => reset(p)}
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
