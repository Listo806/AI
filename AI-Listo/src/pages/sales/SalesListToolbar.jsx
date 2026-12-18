import React, { useEffect, useRef, useState } from "react";
import { Search, Filter, Table2, MoreHorizontal, ChevronDown, Plus, Check, RotateCcw, Download } from "lucide-react";

const STATUS_OPTIONS = {
  Quotes: ["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired"],
  Proposals: ["Draft", "Sent", "Viewed", "Accepted", "Rejected", "Expired"],
  Orders: ["Pending", "Confirmed", "Processing", "Completed", "Cancelled", "Refunded"],
  Contracts: ["Draft", "Active", "Completed", "Expired", "Cancelled"],
  Invoices: ["Draft", "Open", "Paid", "Overdue", "Cancelled", "Refunded"],
  Commissions: ["Pending", "Earned", "Approved", "Paid", "Cancelled"],
  Returns: ["Requested", "Approved", "Processing", "Completed", "Rejected", "Cancelled"],
};

function csvCell(value) {
  let text = String(value ?? "");
  // Prevent spreadsheets from interpreting customer-supplied text as formulas.
  if (/^[\s]*[=+\-@]|^[\t\r\n]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function exportCurrentPage(section, title) {
  const table = section?.querySelector(".sales-ws-table");
  if (!table) return;
  const records = Array.from(table.querySelectorAll("tr"))
    .filter((row) => !row.querySelector(".sales-ws-empty-row"))
    .map((row) => Array.from(row.cells).slice(1, -1).map((cell) =>
      csvCell(cell.innerText.trim().replace(/\s*\n\s*/g, " / "))
    ).join(","));
  if (records.length < 2) return;
  const url = URL.createObjectURL(new Blob(["\uFEFF", records.join("\r\n")], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = title.toLowerCase() + "-current-page.csv";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SalesListToolbar({
  title, search, onSearch, placeholder, status, onStatus,
  compact, onCompact, onRefresh, canExport, newLabel, onCreate, labels = {},
}) {
  const [menu, setMenu] = useState("");
  const root = useRef(null);
  useEffect(() => {
    if (!menu) return undefined;
    const outside = (event) => {
      if (!root.current?.contains(event.target)) setMenu("");
    };
    const escape = (event) => {
      if (event.key === "Escape") {
        root.current?.querySelector('[aria-expanded="true"]')?.focus();
        setMenu("");
      }
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [menu]);

  const toggle = (name) => setMenu((previous) => previous === name ? "" : name);
  const choose = (callback) => {
    root.current?.querySelector('[aria-expanded="true"]')?.focus();
    callback();
    setMenu("");
  };

  return (
    <div className="sales-v4-toolbar" ref={root}>
      <label className="sales-v4-search">
        <Search size={17} />
        <input aria-label={placeholder || `Search ${title.toLowerCase()}`}
          value={search} onChange={(event) => onSearch(event.target.value)}
          placeholder={placeholder || `Search ${title.toLowerCase()}...`} />
      </label>
      <div className="sales-v4-toolbar-actions">
        <div className="sales-v4-dropdown">
          <button type="button" className={status ? "sales-v4-filter-active" : ""}
            aria-expanded={menu === "filters"} onClick={() => toggle("filters")}>
            <Filter size={17} /> {labels.filters || "Filters"}
            {status && <span className="sales-v4-filter-dot" aria-label={status} title={status} />}
            <ChevronDown size={15} />
          </button>
          {menu === "filters" && <div className="sales-v4-menu">
            <strong>{labels.status || "Status"}</strong>
            {["", ...(STATUS_OPTIONS[title] || [])].map((option) =>
              <button type="button" key={option} aria-pressed={status === option}
                onClick={() => choose(() => onStatus(option))}>
                {option || "All statuses"} {status === option && <Check size={15} />}
              </button>
            )}
            <button type="button" className="sales-v4-menu-divider" onClick={() => choose(() => { onSearch(""); onStatus(""); })}>
              <RotateCcw size={15} /> {labels.reset || "Reset"}
            </button>
          </div>}
        </div>
        <div className="sales-v4-dropdown">
          <button type="button" aria-expanded={menu === "view"} onClick={() => toggle("view")}>
            <Table2 size={17} /> {labels.view || "View"} <ChevronDown size={15} />
          </button>
          {menu === "view" && <div className="sales-v4-menu">
            <button type="button" aria-pressed={!compact} onClick={() => choose(() => onCompact(false))}>
              {labels.table || "Table"} {!compact && <Check size={15} />}
            </button>
            <button type="button" aria-pressed={compact} onClick={() => choose(() => onCompact(true))}>
              Compact table {compact && <Check size={15} />}
            </button>
          </div>}
        </div>
        <div className="sales-v4-dropdown">
          <button type="button" aria-expanded={menu === "more"} onClick={() => toggle("more")}>
            <MoreHorizontal size={18} /> {labels.more || "More"} <ChevronDown size={15} />
          </button>
          {menu === "more" && <div className="sales-v4-menu">
            <button type="button" onClick={() => choose(onRefresh)}><RotateCcw size={15} /> Refresh</button>
            <button type="button" disabled={!canExport}
              onClick={() => choose(() => exportCurrentPage(root.current?.closest("section"), title))}>
              <Download size={15} /> Export current page
            </button>
          </div>}
        </div>
        <button type="button" className="sales-v4-primary" onClick={onCreate}>
          <Plus size={19} /> {newLabel}
        </button>
      </div>
    </div>
  );
}
