import React, { useEffect, useRef, useState } from "react";
import {
  RefreshCw,
  UploadCloud,
  Download,
  Trash2,
  FileText,
  Search,
  Plus,
  X,
} from "lucide-react";
import insuranceApi from "../../api/insuranceApi";
import PolicyPicker from "./PolicyPicker";

// Documents tab: a team-scoped library of files (policy PDFs, claim evidence,
// client paperwork). Files live in S3; this lists metadata only and downloads
// through short-lived signed links, so a private bucket keeps documents
// inaccessible without a signature. Access is account-isolated on the server.
const DOC_TYPES = ["Policy", "Claim", "Quote", "ID", "Invoice", "Other"];

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function fmtDate(v) {
  if (!v) return "-";
  const d = new Date(v);
  return isNaN(d.getTime()) ? "-" : d.toLocaleDateString("en-US");
}

export default function DocumentsSection({ searchRequest, onChanged }) {
  const [docs, setDocs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadError, setUploadError] = useState("");

  const [file, setFile] = useState(null);
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState("Policy");
  const [policy, setPolicy] = useState(null);
  const [notes, setNotes] = useState("");
  const [uploading, setUploading] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const fileInputRef = useRef(null);
  const uploadDialogRef = useRef(null);
  const listRequest = useRef(0);
  const latestSearch = useRef(search);
  latestSearch.current = search;

  useEffect(() => {
    const dialog = uploadDialogRef.current;
    if (!uploadOpen || !dialog) return undefined;
    if (!dialog.open) dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
    };
  }, [uploadOpen]);

  const load = async (searchTerm = latestSearch.current) => {
    const requestId = ++listRequest.current;
    setLoading(true);
    setError("");
    try {
      const res = await insuranceApi.listDocuments({
        search: searchTerm.trim() || undefined,
        limit: 100,
      });
      if (requestId === listRequest.current) setDocs(res?.data || []);
    } catch {
      if (requestId === listRequest.current) setError("Could not load documents.");
    } finally {
      if (requestId === listRequest.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (searchRequest?.tab === "Documents") setSearch(searchRequest.query || "");
  }, [searchRequest]);

  // Update the list as the search changes, and discard stale responses.
  useEffect(() => {
    const timer = setTimeout(() => load(search), 250);
    return () => {
      clearTimeout(timer);
      ++listRequest.current;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  const resetForm = () => {
    setFile(null);
    setTitle("");
    setDocType("Policy");
    setPolicy(null);
    setNotes("");
    setUploadError("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const closeUpload = () => {
    if (uploading) return;
    resetForm();
    uploadDialogRef.current?.close();
    setUploadOpen(false);
  };

  const upload = async () => {
    if (uploading) return;
    if (!file) {
      setUploadError("Choose a file to upload.");
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      setUploadError("The file must be 20MB or smaller.");
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      const fd = new FormData();
      fd.append("file", file);
      if (title.trim()) fd.append("title", title.trim());
      if (docType) fd.append("docType", docType);
      if (policy?.id) fd.append("policyId", policy.id);
      if (notes.trim()) fd.append("notes", notes.trim());
      await insuranceApi.uploadDocument(fd);
      resetForm();
      uploadDialogRef.current?.close();
      setUploadOpen(false);
      onChanged?.();
      await load();
    } catch (e) {
      setUploadError(e?.message || "Upload failed.");
    } finally {
      setUploading(false);
    }
  };

  const download = async (doc) => {
    setBusyId(doc.id);
    // Open the tab synchronously on the click so it is tied to the user gesture
    // (avoids popup blockers), then point it at the signed URL once it arrives.
    const win = window.open("about:blank", "_blank");
    try {
      const res = await insuranceApi.getDocumentLink(doc.id);
      if (res?.url) {
        if (win) win.location.href = res.url;
        else window.open(res.url, "_blank", "noopener");
      } else if (win) {
        win.close();
      }
    } catch (e) {
      if (win) win.close();
      setError(e?.message || "Could not open document.");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (doc) => {
    if (!window.confirm(`Delete "${doc.title || doc.fileName}"? This cannot be undone.`)) {
      return;
    }
    setBusyId(doc.id);
    try {
      await insuranceApi.deleteDocument(doc.id);
      await load();
    } catch (e) {
      setError(e?.message || "Delete failed.");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="insurance-ws-policies iw-v4-documents">
      <div className="iw-v4-toolbar iw-v4-simple-toolbar">
        <form className="iw-v4-search" onSubmit={e=>{e.preventDefault();load(search);}}>
          <Search size={18}/><input aria-label="Search documents" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search documents..."/>
        </form>
        <div className="iw-v4-toolbar-actions"><button type="button" className="iw-v4-refresh" title="Refresh documents" aria-label="Refresh documents" onClick={()=>load()}><RefreshCw size={20}/></button>
        <button type="button" className="iw-v4-primary" aria-haspopup="dialog" onClick={()=>{resetForm();setUploadOpen(true);}}><Plus size={18}/> Upload Document</button></div>
      </div>
      {error && <div className="insurance-doc-mobile-error" role="alert" style={ST.error}>{error}</div>}

      {/* A real modal: never insert an upload card into the document list. */}
      {uploadOpen && (
        <dialog
          ref={uploadDialogRef}
          className="iw-v41-doc-dialog"
          aria-labelledby="iw-v41-upload-title"
          onCancel={(event) => { event.preventDefault(); closeUpload(); }}
        >
          <div className="iw-v41-doc-dialog-head">
            <h2 id="iw-v41-upload-title">Upload Document</h2>
            <button type="button" aria-label="Close upload dialog" disabled={uploading} onClick={closeUpload}><X size={20}/></button>
          </div>
          <div className="iw-v41-doc-dialog-content">
            {uploadError && <p className="iw-v41-doc-error" role="alert">{uploadError}</p>}
            <div className="iw-v41-doc-form">
              <label className="iw-v41-doc-file iw-v41-doc-field">
                <span>File</span>
                <span className="iw-v41-doc-file-control">
                  <UploadCloud size={19} aria-hidden="true"/>
                  <span>{file ? file.name : "Choose file"}</span>
                  <input ref={fileInputRef} aria-label="Choose document file" type="file"
                    disabled={uploading} accept=".pdf,.doc,.docx,.xls,.xlsx,.csv,.txt,image/*"
                    onChange={e=>{setFile(e.target.files?.[0] || null);setUploadError("");}}/>
                </span>
                <small>PDF, Word, Excel, CSV, text or images. Up to 20MB.</small>
              </label>
              <label className="iw-v41-doc-field">
                <span>Title (optional)</span>
                <input type="text" placeholder="Document title" value={title} disabled={uploading} onChange={e=>setTitle(e.target.value)}/>
              </label>
              <label className="iw-v41-doc-field">
                <span>Document type</span>
                <select value={docType} disabled={uploading} onChange={e=>setDocType(e.target.value)}>
                  {DOC_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
                </select>
              </label>
              <div className="iw-v41-doc-field iw-v41-doc-full">
                <span>Linked policy (optional)</span>
                <fieldset disabled={uploading} className="iw-v41-doc-policy"><PolicyPicker value={policy} onChange={setPolicy} placeholder="Search policies to attach this document to..."/></fieldset>
              </div>
              <label className="iw-v41-doc-field iw-v41-doc-full">
                <span>Notes (optional)</span>
                <textarea rows={2} value={notes} disabled={uploading} onChange={e=>setNotes(e.target.value)} placeholder="Notes"/>
              </label>
            </div>
          </div>
          <div className="iw-v41-doc-dialog-actions">
            <button type="button" className="iw-v41-doc-cancel" onClick={closeUpload} disabled={uploading}>Cancel</button>
            <button type="button" className="iw-v41-doc-submit" onClick={upload} disabled={uploading || !file}>{uploading ? "Uploading…" : "Upload Document"}</button>
          </div>
        </dialog>
      )}

      {/* List */}
      {loading ? (
        <p style={{ color: "#64748b", fontSize: 14 }}>Loading…</p>
      ) : error && docs.length === 0 ? null : docs.length === 0 ? (
        <div className="insurance-doc-mobile-empty" style={ST.empty}>
          <FileText size={64} strokeWidth={1.65} aria-hidden="true" />
          <p>{search.trim() ? "No documents match your search." : "No documents yet."}</p>
        </div>
      ) : (
        <div className="insurance-doc-mobile-table-wrap" style={ST.tableWrap}>
          <table className="insurance-doc-mobile-table" style={ST.table}>
            <thead>
              <tr>
                <th className="insurance-doc-mobile-th" style={ST.th}>Document</th>
                <th className="insurance-doc-mobile-th" style={ST.th}>Type</th>
                <th className="insurance-doc-mobile-th" style={ST.th}>Policy</th>
                <th className="insurance-doc-mobile-th" style={ST.th}>Size</th>
                <th className="insurance-doc-mobile-th" style={ST.th}>Uploaded</th>
                <th className="insurance-doc-mobile-th insurance-doc-mobile-actions-head" style={{ ...ST.th, textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id} className="insurance-doc-mobile-tr" style={ST.tr}>
                  <td className="insurance-doc-mobile-td" style={ST.td}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <FileText size={16} style={{ color: "#64748b", flexShrink: 0 }} />
                      <div style={{ minWidth: 0 }}>
                        <div className="insurance-doc-mobile-title" style={ST.docTitle}>{d.title || d.fileName}</div>
                        {d.fileName && d.title !== d.fileName && (
                          <div className="insurance-doc-mobile-file" style={ST.docFile}>{d.fileName}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="insurance-doc-mobile-td" style={ST.td}>{d.docType || "-"}</td>
                  <td className="insurance-doc-mobile-td" style={ST.td}>{d.policyNumber || "-"}</td>
                  <td className="insurance-doc-mobile-td" style={ST.td}>{fmtSize(d.size)}</td>
                  <td className="insurance-doc-mobile-td" style={ST.td}>{fmtDate(d.createdAt)}</td>
                  <td className="insurance-doc-mobile-td insurance-doc-mobile-actions-cell" style={{ ...ST.td, textAlign: "right", whiteSpace: "nowrap" }}>
                    <button
                      className="insurance-doc-mobile-icon-action" style={ST.iconAction}
                      title="Download"
                      disabled={busyId === d.id}
                      onClick={() => download(d)}
                    >
                      <Download size={16} />
                    </button>
                    <button
                      className="insurance-doc-mobile-icon-action danger" style={{ ...ST.iconAction, color: "#dc2626" }}
                      title="Delete"
                      disabled={busyId === d.id}
                      onClick={() => remove(d)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

const ST = {
  error: { background: "#fef2f2", color: "#b91c1c", border: "1px solid #fecaca", borderRadius: 8, padding: "10px 12px", fontSize: 13, marginBottom: 12 },
  empty: { border: "1px dashed #e5e7eb", borderRadius: 12, padding: "36px 16px", textAlign: "center", color: "#94a3b8", display: "flex", flexDirection: "column", alignItems: "center", gap: 8 },
  tableWrap: { border: "1px solid #e5e7eb", borderRadius: 12, overflowX: "auto", background: "#fff" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 14 },
  th: { textAlign: "left", padding: "12px 14px", fontSize: 12, fontWeight: 600, color: "#64748b", textTransform: "uppercase", letterSpacing: ".03em", borderBottom: "1px solid #eef2f7", whiteSpace: "nowrap" },
  tr: { borderBottom: "1px solid #f1f5f9" },
  td: { padding: "12px 14px", color: "#334155", verticalAlign: "middle" },
  docTitle: { fontWeight: 600, color: "#0f172a", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 },
  docFile: { fontSize: 12, color: "#94a3b8", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 },
  iconAction: { border: "1px solid #e5e7eb", background: "#fff", borderRadius: 8, padding: 7, cursor: "pointer", color: "#475569", marginLeft: 6 },
};
