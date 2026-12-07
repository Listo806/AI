import { useEffect, useState } from "react";
import WorkspaceRenewal from "./WorkspaceRenewal";
import workspaceApi from "../api/workspaceApi";
const names = { 'business-suite':'Business Suite', sales:'Sales Workspace', 'e-commerce':'E-Commerce', 'customer-service':'Customer Service', team:'Team Workspace', 'real-estate':'Real Estate Workspace', financial_services:'Financial Services', insurance:'Insurance Workspace', 'aesthetic-wellness':'Aesthetic & Wellness', 'clinic-medical':'Clinic & Medical' };
const money = cents => Number.isFinite(Number(cents)) && cents != null ? new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(Number(cents)/100) : '—';
const date = value => value && !Number.isNaN(new Date(value).getTime()) ? new Date(value).toLocaleDateString() : '—';
export default function WorkspaceBankBilling({teamId}) {
  const [state,setState]=useState({loading:true});
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let alive=true;
    setState({loading:true});
    workspaceApi.getBankBillingSummary().then(data=>{
      if(!alive)return;
      if(data?.accountId!==teamId || !Array.isArray(data.items)) throw new Error('Billing account could not be verified.');
      setState({data});
    }).catch(()=>{if(alive)setState({error:true});});
    return ()=>{alive=false;};
  },[teamId,revision]);
  const d=state.data;
  return <section aria-label="Workspace billing" style={{padding:'12px 0',borderTop:'1px solid #e5e7eb'}}>
    <h4>Workspace billing · Bank transfer</h4>
    {state.loading&&<p role="status">Loading workspace billing…</p>}
    {state.error&&<p role="alert">Workspace billing is unavailable. Account owner access is required.</p>}
    {d&&<>
      <div className="metric-row-item"><span>Active workspaces</span><strong>{d.activeWorkspaceCount}</strong></div>
      <div className="metric-row-item"><span>Paid bank-transfer workspaces</span><strong>{d.paidWorkspaceCount}</strong></div>
      <div className="metric-row-item"><span>Monthly workspace subtotal (before tax)</span><strong>{money(d.workspaceMonthlySubtotalCents)}</strong></div>
      {d.items.map(item=><div key={item.workspace_instance_id} style={{padding:'10px 0',borderBottom:'1px solid #e5e7eb'}}>
        <strong>{names[item.workspace_type]||item.workspace_type}</strong>
        <p>{money(item.monthly_cents)} / month · {item.access_status}</p>
        <p>Next billing date: {date(item.next_billing_at)}</p>
        <small>Workspace ID: {item.workspace_instance_id}</small>
      </div>)}
      {!d.items.length&&<p>No paid bank-transfer workspaces.</p>}
      <p>Workspace charges are separate from your base plan and user charges. Renewal payment is not collected automatically.</p>
    </>}
    <WorkspaceRenewal key={teamId} teamId={teamId} onUpdated={()=>setRevision(n=>n+1)} />
    <button type="button" className="btn-link-navigation" disabled={state.loading} onClick={()=>setRevision(n=>n+1)}>Refresh workspace billing</button>
  </section>;
}
