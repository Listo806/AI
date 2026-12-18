import React, { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  Search,
  File,
  Plus,
  Eye,
  Pencil,
  MoreVertical,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import insuranceApi from "../../api/insuranceApi";
import ClaimModal from "./ClaimModal";
import "./Claims.css";

function formatMoney(value) {
  if (value == null || value === "") return "-";
  const n = Number(value);
  if (!isFinite(n)) return "-";
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2 })}`;
}

function formatDate(value) {
  if (!value) return "-";
  const d = new Date(value);
  if (isNaN(d.getTime())) return "-";
  return d.toLocaleDateString("en-US", {
    month: "short",
    day: "2-digit",
    year: "numeric",
  });
}

function toClaimRow(c) {
  return {
    uuid: c.id,
    number: c.claimNumber || c.id,
    policy: c.policyNumber || "-",
    holder: c.policyHolder || c.contactName || "",
    type: c.claimType || "-",
    filed: formatDate(c.filedDate),
    claimed: formatMoney(c.amountClaimed),
    approved: formatMoney(c.amountApproved),
    paid: formatMoney(c.amountPaid),
    status: c.status || "New",
  };
}

function pageWindow(current, totalPages) {
  const pages = [];
  const max = 7;
  if (totalPages <= max) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
    return pages;
  }
  pages.push(1);
  let start = Math.max(2, current - 1);
  let end = Math.min(totalPages - 1, current + 1);
  if (current <= 3) {
    start = 2;
    end = 4;
  } else if (current >= totalPages - 2) {
    start = totalPages - 3;
    end = totalPages - 1;
  }
  if (start > 2) pages.push("...");
  for (let i = start; i <= end; i++) pages.push(i);
  if (end < totalPages - 1) pages.push("...");
  pages.push(totalPages);
  return pages;
}

const EMPTY_CELL_STYLE = {
  textAlign: "center",
  padding: "36px 16px",
  color: "#64748b",
};

export default function ClaimsSection({ searchRequest, onChanged }) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [claims, setClaims] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  useEffect(()=>{
    if(searchRequest?.tab === "Claims"){setSearch(searchRequest.query);setPage(1);}
  },[searchRequest]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState("view");
  const [modalClaimId, setModalClaimId] = useState(null);
  const [modalNonce, setModalNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const handle = setTimeout(() => {
      insuranceApi
        .listClaims({ search: search.trim() || undefined, page, limit })
        .then((res) => {
          if (cancelled) return;
          const data = Array.isArray(res?.data)
            ? res.data
            : Array.isArray(res)
              ? res
              : [];
          setClaims(data.map(toClaimRow));
          setTotal(Number(res?.total ?? data.length) || 0);
          setLoading(false);
        })
        .catch((e) => {
          if (cancelled) return;
          setClaims([]);
          setTotal(0);
          setError(e?.message || "Failed to load claims");
          setLoading(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(handle);
    };
  }, [search, page, limit, refreshTick]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const from = total === 0 ? 0 : (safePage - 1) * limit + 1;
  const to = Math.min(safePage * limit, total);
  const pages = useMemo(
    () => pageWindow(safePage, totalPages),
    [safePage, totalPages],
  );

  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const openCreate = () => {
    setModalMode("create");
    setModalClaimId(null);
    setModalNonce((n) => n + 1);
    setModalOpen(true);
  };
  const openView = (id) => {
    setModalMode("view");
    setModalClaimId(id);
    setModalNonce((n) => n + 1);
    setModalOpen(true);
  };
  const openEdit = (id) => {
    setModalMode("edit");
    setModalClaimId(id);
    setModalNonce((n) => n + 1);
    setModalOpen(true);
  };
  const closeModal = () => setModalOpen(false);
  const handleSaved = () => { setRefreshTick((t) => t + 1); onChanged?.(); };

  return (
    <section className="insurance-ws-policies iw-v4-record iw-v4-claims">
      <div className="iw-v4-toolbar iw-v4-simple-toolbar">
        <label className="iw-v4-search"><Search size={18}/><input value={search} aria-label="Search claims" onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Search claims..."/></label>
        <button type="button" className="iw-v4-primary" onClick={openCreate}><Plus size={18}/> New Claim</button>
      </div>
      <div className="insurance-ws-section-head">
        <div>
          <h2>Claims</h2>
          <p>Track and manage claims against your policies</p>
        </div>
        <div className="insurance-ws-section-actions">
          <button className="primary" onClick={openCreate}>
            <Plus size={14} /> New Claim
          </button>
        </div>
      </div>

      <div className="insurance-ws-filters">
        <label>
          <Search size={14} />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search claims..."
          />
        </label>
      </div>

      <div className="insurance-ws-mobile-record-list">
        {loading ? (
          <div className="insurance-ws-mobile-empty">{t("common.loading")}</div>
        ) : error ? (
          <div className="insurance-ws-mobile-empty error">{error}</div>
        ) : claims.length === 0 ? (
          <div className="insurance-ws-mobile-empty">{t("insuranceWorkspace.noRecords")}</div>
        ) : (
          claims.map((claim, index) => (
            <article className={`insurance-ws-mobile-record-card tone-${(index % 5) + 1}`} key={claim.uuid} onClick={() => openView(claim.uuid)}>
              <div className="insurance-ws-mobile-record-icon"><span>CL</span></div>
              <div className="insurance-ws-mobile-record-main"><strong>{claim.number}</strong><b>{claim.policy}</b>{claim.holder && <span>{claim.holder}</span>}<small>{claim.type}</small></div>
              <div className="insurance-ws-mobile-record-mid"><small>{t("insuranceWorkspace.fields.claimed")}</small><strong>{claim.claimed}</strong><small>{t("insuranceWorkspace.fields.approved")}</small><span>{claim.approved}</span><small>{t("insuranceWorkspace.fields.paid")}</small><span>{claim.paid}</span></div>
              <div className="insurance-ws-mobile-record-side"><small>{t("insuranceWorkspace.fields.status")}</small><span className="iw-pill">{claim.status}</span><small>{t("insuranceWorkspace.fields.filed")}</small><b>{claim.filed}</b></div>
              <ChevronRight size={20} className="insurance-ws-mobile-record-arrow" />
            </article>
          ))
        )}
      </div>

      <div className="insurance-ws-table-wrap">
        <table className="insurance-ws-table">
          <thead>
            <tr>
              <th>
                <input type="checkbox" />
              </th>
              <th>Claim #</th>
              <th>Policy</th>
              <th>Type</th>
              <th>Filed</th>
              <th>Claimed</th>
              <th>Approved</th>
              <th>Paid</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={10} style={EMPTY_CELL_STYLE}>
                  Loading claims...
                </td>
              </tr>
            ) : error ? (
              <tr>
                <td colSpan={10} style={EMPTY_CELL_STYLE}>
                  {error}
                </td>
              </tr>
            ) : claims.length === 0 ? (
              <tr>
                <td colSpan={10} style={EMPTY_CELL_STYLE}>
                  <div className="iw-v4-empty"><File size={54}/><strong>{search.trim() ? "No claims match your search." : "No claims yet."}</strong></div>
                </td>
              </tr>
            ) : (
              claims.map((claim) => (
                <tr key={claim.uuid}>
                  <td>
                    <input type="checkbox" />
                  </td>
                  <td className="policy-id">{claim.number}</td>
                  <td>
                    <div className="insurance-ws-two-line">
                      <strong>{claim.policy}</strong>
                      {claim.holder && <span>{claim.holder}</span>}
                    </div>
                  </td>
                  <td>{claim.type}</td>
                  <td>{claim.filed}</td>
                  <td>{claim.claimed}</td>
                  <td>{claim.approved}</td>
                  <td>{claim.paid}</td>
                  <td>
                    <span className="iw-pill">{claim.status}</span>
                  </td>
                  <td>
                    <div className="insurance-ws-row-actions">
                      <Eye
                        size={14}
                        style={{ cursor: "pointer" }}
                        onClick={() => openView(claim.uuid)}
                      />
                      <Pencil
                        size={14}
                        style={{ cursor: "pointer" }}
                        onClick={() => openEdit(claim.uuid)}
                      />
                      <MoreVertical
                        size={14}
                        style={{ cursor: "pointer" }}
                        onClick={() => openView(claim.uuid)}
                      />
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className={`insurance-ws-pagination ${!total && page===1 ? "iw-v4-empty-pagination" : ""}`}>
        <span>
          {total === 0
            ? "No claims"
            : `Showing ${from} to ${to} of ${total.toLocaleString("en-US")} claims`}
        </span>
        <div>
          <button
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
          >
            <ChevronLeft size={14} />
          </button>
          {pages.map((n, i) =>
            n === "..." ? (
              <span key={`gap-${i}`}>...</span>
            ) : (
              <button
                key={n}
                className={n === safePage ? "active" : ""}
                onClick={() => setPage(n)}
              >
                {n}
              </button>
            ),
          )}
          <button
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
          >
            <ChevronRight size={14} />
          </button>
        </div>
        <select
          value={limit}
          onChange={(e) => {
            setLimit(Number(e.target.value));
            setPage(1);
          }}
        >
          <option value="20">20 / page</option>
          <option value="50">50 / page</option>
          <option value="100">100 / page</option>
        </select>
      </div>

      <ClaimModal
        key={modalNonce}
        open={modalOpen}
        mode={modalMode}
        claimId={modalClaimId}
        onClose={closeModal}
        onSaved={handleSaved}
      />
    </section>
  );
}
