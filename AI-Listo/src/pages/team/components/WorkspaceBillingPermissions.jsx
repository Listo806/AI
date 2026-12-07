import { useEffect, useRef, useState } from "react";
import workspaceApi from "../../../api/workspaceApi";
export default function WorkspaceBillingPermissions({teamId}) {
  const [data,setData]=useState(null), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const lock=useRef(false);
  useEffect(()=>{let active=true; if(teamId) workspaceApi.getBillingPermissions().then(d=>{if(active)setData(d);}).catch(e=>{if(active)setError(e.message||'Unable to load permissions');}); return ()=>{active=false;};},[teamId]);
  async function change(admin,allowed){
    if(lock.current || !data?.canManage || data.teamId!==teamId)return;
    lock.current=true;setBusy(true);setError('');
    try {await workspaceApi.setBillingPermission(admin.userId,allowed);setData(await workspaceApi.getBillingPermissions());}
    catch(e){setError(e.message||'Unable to update permission');}
    finally{lock.current=false;setBusy(false);}
  }
  if(!teamId)return null;
  if(error&&!data)return <p role="alert">{error}</p>;
  if(!data?.canManage||data.teamId!==teamId)return null;
  return <section className="team-card" style={{padding:16,marginBottom:16}}>
    <h3>Workspace billing permissions</h3>
    <p>Only the account owner can grant active administrators permission to purchase additional workspaces. This does not enable checkout while billing is unavailable.</p>
    {error&&<p role="alert">{error}</p>}
    {!data.admins.length&&<p>No active administrators.</p>}
    {data.admins.map(admin=><label key={admin.userId} style={{display:'flex',gap:12,alignItems:'center',padding:'8px 0'}}><input type="checkbox" checked={admin.allowed===true} disabled={busy} onChange={e=>change(admin,e.target.checked)}/><span>{admin.name||admin.email} — {admin.email}</span></label>)}
  </section>;
}
