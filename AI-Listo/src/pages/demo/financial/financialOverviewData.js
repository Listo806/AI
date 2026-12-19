// Pure overview calculations on existing, permission-scoped list responses.
// No writes, storage, account balances or market-price requests.
const PAGE_SIZE = 100;
const MAX_PAGES = 100;
export const PERIODS = [
  ["this_month", "This Month"], ["last_month", "Last Month"],
  ["last_30_days", "Last 30 Days"], ["all", "All Time"],
];
export const REVIEW_PERIODS = [[7, "Next 7 Days"], [14, "Next 14 Days"], [30, "Next 30 Days"], [90, "Next 90 Days"]];
const appOrder = ["Pending", "Approved", "In Progress", "Pending Documents", "Under Review", "Draft", "Declined", "Cancelled"];
const investmentOrder = ["Equity", "Fixed Income", "Cash"];

function localDay(value) {
  if (!value) return null;
  const plain = typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
  const date = new Date(plain ? value + "T00:00:00" : value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}
// DATE columns can be serialized as ISO midnight UTC by the database driver.
const calendarField = value => typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0,10) : value;
function shiftDay(date, days) {
  const next = new Date(date);
  next.setDate(next.getDate() + days);
  return next;
}
export function inPeriod(value, period, now = new Date()) {
  if (period === "all") return true;
  const d = localDay(value), today = localDay(now);
  if (!d || !today) return false;
  let from, to;
  if (period === "last_30_days") { from = shiftDay(today, -29); to = shiftDay(today, 1); }
  else if (period === "last_month") {
    from = new Date(today.getFullYear(), today.getMonth() - 1, 1);
    to = new Date(today.getFullYear(), today.getMonth(), 1);
  } else {
    from = new Date(today.getFullYear(), today.getMonth(), 1);
    to = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  }
  return d >= from && d < to && d <= today;
}

function grouped(rows, label, number, order) {
  const totals = new Map();
  for (const row of rows) {
    const key = label(row);
    totals.set(key, (totals.get(key) || 0) + number(row));
  }
  const rank = value => { const index = order.indexOf(value); return index < 0 ? order.length : index; };
  return [...totals.entries()].map(([label, value]) => ({label, value}))
    .sort((a, b) => rank(a.label) - rank(b.label) || a.label.localeCompare(b.label));
}
export function applicationBreakdown(rows, period, now) {
  return grouped(rows.filter(r => inPeriod(r.submittedDate ? calendarField(r.submittedDate) : r.createdAt, period, now)),
    r => String(r.status || "Unknown"), () => 1, appOrder);
}
export function portfolioBreakdown(rows, period, now) {
  return grouped(rows.filter(r => String(r.status).toLowerCase() === "active" && inPeriod(r.asOfDate ? calendarField(r.asOfDate) : r.createdAt, period, now)),
    r => String(r.category || "Uncategorized"), r => Number(r.amount) || 0, investmentOrder);
}
export function activities(rows, filter = "all", now = new Date()) {
  const today = localDay(now);
  return rows.filter(r => r.updatedAt || r.createdAt).map(r => ({
    id: r.id, name: r.clientName || r.clientNumber || "—", status: r.status || "—",
    at: r.updatedAt || r.createdAt,
  })).filter(r => {
    const day = localDay(r.at);
    if (!day) return false;
    if (filter === "all") return true;
    if (filter.startsWith("status:")) return r.status === filter.slice(7);
    const days = filter === "today" ? 1 : filter === "week" ? 7 : 30;
    return day >= shiftDay(today, 1 - days) && day <= today;
  }).sort((a,b) => new Date(b.at) - new Date(a.at) || String(a.id).localeCompare(String(b.id)));
}
export function upcomingReviews(rows, days, now = new Date()) {
  const today = localDay(now);
  const end = shiftDay(today, Number(days));
  return rows.filter(r => {
    const review = localDay(calendarField(r.nextReviewDate));
    return review && review >= today && review <= end;
  }).map(r => ({id:r.id, name:r.clientName || r.clientNumber || "—", date:calendarField(r.nextReviewDate)}))
    .sort((a,b) => localDay(a.date) - localDay(b.date) || String(a.id).localeCompare(String(b.id)));
}

const fields = {
  applications: ["id", "clientName", "clientNumber", "status", "submittedDate", "createdAt", "updatedAt"],
  investments: ["id", "status", "category", "amount", "asOfDate", "createdAt"],
  clients: ["id", "clientName", "clientNumber", "status", "createdAt", "updatedAt", "nextReviewDate"],
};
// Retrieve complete lists in pages, retaining only fields needed by the overview.
// Stop in-flight pagination after unmount; fail explicitly rather than show partial totals.
export async function loadOverviewRows(api, kind, isCancelled = () => false) {
  const method = {applications:"listApplications", investments:"listInvestments", clients:"listClients"}[kind];
  if (!method || typeof api?.[method] !== "function") throw Error("Overview source unavailable.");
  const rows = [], seen = new Set();
  for (let page = 1; page <= MAX_PAGES; page++) {
    if (isCancelled()) throw Error("Overview request cancelled.");
    const res = await api[method]({page, limit:PAGE_SIZE, ...(kind === "investments" ? {status:"Active"} : {})});
    if (isCancelled()) throw Error("Overview request cancelled.");
    if (!Array.isArray(res?.data) || res.total == null || !Number.isInteger(Number(res.total)) || Number(res.total) < 0) throw Error("Invalid overview response.");
    const total = Number(res.total);
    if (total > PAGE_SIZE * MAX_PAGES) throw Error("Too many records for this summary. Use Reports for larger datasets.");
    for (const record of res.data) {
      if (!record?.id || seen.has(record.id)) throw Error("Records changed while loading. Please retry.");
      seen.add(record.id);
      rows.push(Object.fromEntries(fields[kind].map(k => [k, record[k]])));
    }
    if (rows.length === total) return rows;
    if (!res.data.length || rows.length > total) throw Error("Records changed while loading. Please retry.");
  }
  throw Error("Unable to load all overview records.");
}
