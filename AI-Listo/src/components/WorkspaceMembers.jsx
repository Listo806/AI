import { useEffect, useState, useRef } from "react";
import workspaceApi from "../api/workspaceApi";
export default function WorkspaceMembers({ workspace, onClose }) {
  const id = workspace.workspaceInstanceId;
  const [members, setMembers] = useState([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [ready, setReady] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let active = true;
    workspaceApi.getMembers(id).then(data => {
      if (active) { setMembers(data.members || []); setReady(true); }
    }).catch(e => { if (active) setError(e.message || "Unable to load workspace permissions"); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [id]);
  async function change(member) {
    if (lock.current || !ready) return;
    lock.current = true; setBusy(true); setError("");
    try {
      await workspaceApi.setMember(id, member.userId, !member.granted);
      const data = await workspaceApi.getMembers(id);
      setMembers(data.members || []);
    } catch (e) { setError(e.message || "Unable to update permissions. Reopen to refresh."); setReady(false); }
    finally { lock.current = false; setBusy(false); }
  }
  return <div className="crm-workspace-stage-backdrop">
    <section className="crm-workspace-stage" role="dialog" aria-modal="true" aria-label="Workspace access" style={{maxHeight:"80vh",overflowY:"auto"}}>
      <h2>Workspace access</h2><p>{workspace.name}</p>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Loading…</p>}
      {ready && !members.length && <p>No other active account members.</p>}
      {ready && members.map(member => <div key={member.userId} style={{display:"flex",justifyContent:"space-between",gap:12,padding:"10px 0",alignItems:"center"}}>
        <span style={{overflowWrap:"anywhere"}}>{member.name || member.email || member.userId}<br/><small>{member.email}</small></span>
        <button type="button" disabled={busy} onClick={() => change(member)}>{member.granted ? "Revoke access" : "Grant access"}</button>
      </div>)}
      <button type="button" disabled={busy && ready} onClick={onClose}>Close</button>
    </section>
  </div>;
}
