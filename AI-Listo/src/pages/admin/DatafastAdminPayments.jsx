import React, { useEffect, useState } from 'react';
import apiClient from '../../api/apiClient';

function CaseForm({p,customerId,refresh}) {
  const [type,setType]=useState('full'); const [amount,setAmount]=useState(''); const [note,setNote]=useState(''); const [busy,setBusy]=useState(false); const [error,setError]=useState('');
  const [requestId]=useState(()=>crypto.randomUUID());
  const review=p.status==='review_required';
  const cents=Math.round(Number(amount)*100);
  const valid=note.trim() && (review || type==='full' || (Number.isSafeInteger(cents)&&cents>0&&cents<=p.remaining_cents));
  async function submit(e){e.preventDefault();if(busy||!valid)return;setBusy(true);setError('');try{await apiClient.request(`/admin/datafast/customers/${encodeURIComponent(customerId)}/payments/${p.kind}/${p.id}/cases`,{method:'POST',body:JSON.stringify({requestId,action:review?'reconciliation_note':'refund_request',type,amountCents:cents,note})});refresh();}catch{setError('Unable to record case. Refresh before retrying.');}finally{setBusy(false);}}
  return <form onSubmit={submit} className="cxc-design-refund"><strong>{review?'Reconciliation note':'Refund request — no money moved'}</strong>{!review&&<><p>Datafast: same-day reversals are handled via the approved void API or POPP. Prior-day refunds require a written request to the acquiring bank. Confirm the transaction date, cut-off and method with Datafast; no automatic refund or subscription cancellation is performed here.</p><div>Unreserved balance: USD {(p.remaining_cents/100).toFixed(2)}</div><select value={type} onChange={e=>setType(e.target.value)}><option value="full">Full remaining balance</option><option value="partial">Partial refund</option></select>{type==='partial'&&<input aria-label="USD amount" type="number" min="0.01" step="0.01" max={p.remaining_cents/100} value={amount} onChange={e=>setAmount(e.target.value)}/>}</>}<label>Reason / evidence reference<textarea maxLength={1000} required value={note} onChange={e=>setNote(e.target.value)}/></label><button className="cxc-btn" disabled={busy||!valid}>{review?'Record note':'Record refund request'}</button>{error&&<div role="alert">{error}</div>}</form>;
}
function ReconcileButton({p,customerId,refresh}) {
  const [busy,setBusy]=useState(false); const [message,setMessage]=useState('');
  async function run(){if(busy)return;setBusy(true);setMessage('');try{const r=await apiClient.request(`/admin/datafast/customers/${encodeURIComponent(customerId)}/payments/${p.kind}/${p.id}/reconcile`,{method:'POST'});setMessage(r.outcome || 'Review required');}catch{setMessage('Reconciliation unavailable. No new charge requested.');}finally{setBusy(false);}}
  return <div><button type="button" className="cxc-btn" disabled={busy} onClick={run}>{busy?'Checking…':'Check with Datafast'}</button>{message&&<div role="status">{message} <button type="button" onClick={refresh}>Refresh history</button></div>}</div>;
}
function SandboxVoid({p,customerId,refresh}){
  const [reason,setReason]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const submit=async e=>{
    e.preventDefault();if(busy||!confirmed||!reason.trim())return;
    setBusy(true);setError('');
    try{await apiClient.request(`/admin/datafast/customers/${encodeURIComponent(customerId)}/payments/checkout/${p.id}/certification-void`,{method:'POST',body:JSON.stringify({reason,consent:true,acceptedAmountCents:312})});refresh();}
    catch{setError('Void outcome unavailable. Refresh and reconcile with Datafast; do not retry.');}finally{setBusy(false);}
  };
  if(p.certificationVoid){
    const v=p.certificationVoid;
    return <div><strong>Sandbox void: {v.status}</strong>{v.response_json&&<button type="button" onClick={()=>{
      const url=URL.createObjectURL(new Blob([JSON.stringify({environment:'sandbox',redacted:true,orderId:p.id,void:v},null,2)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download=`datafast-v53-void-${p.id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }}>Download void JSON</button>}</div>;
  }
  if(!p.sandboxVoidEnabled)return null;
  return <form className="cxc-design-refund" onSubmit={submit}><strong>Sandbox void — USD 3.12</strong><label>Reason<textarea required maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Confirm one full test void; no production payment.</label><button className="cxc-btn" disabled={busy||!!error||!confirmed||!reason.trim()}>Confirm sandbox void</button>{error&&<p role="alert">{error}</p>}</form>;
}
export default function DatafastAdminPayments({ customerId }) {
  const [state, setState] = useState({ loading: true });
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    setState({ loading: true });
    apiClient.request(`/admin/datafast/customers/${encodeURIComponent(customerId)}/payments`)
      .then(data => { if (active) setState({ data }); })
      .catch(() => { if (active) setState({ error: true }); });
    return () => { active = false; };
  }, [customerId, revision]);
  const items = state.data?.items;
  return <div className="cxc-card-order-detail">
    <strong>Datafast payments</strong> <button type="button" className="cxc-final-link" onClick={() => setRevision(v => v+1)}>Refresh</button>
    {state.loading && <div>Loading Datafast payments…</div>}
    {state.error && <div role="alert">Datafast payment history unavailable.</div>}
    {Array.isArray(items) && !items.length && <div>No Datafast transactions.</div>}
    {Array.isArray(items) && items.map(p => <details key={`${p.kind}-${p.id}`} className="cxc-final-order">
      <summary>{p.kind === 'renewal' ? 'Renewal' : 'Card checkout'} · {p.currency} {(Number(p.amount_cents)/100).toFixed(2)} · {p.v53_validation_closed_at?'validation reconciled':p.status}{p.environment === 'sandbox' ? ' (TEST)' : ''}</summary>
      <div>Order: {p.id}</div><div>Date: {new Date(p.created_at).toLocaleString()}</div>
      <div>Gateway payment: {p.provider_payment_id || '—'}</div><div>Result: {p.result_code || '—'}</div>
      {!p.v53_case&&['created','pending','review_required','verified'].includes(p.status)&&<ReconcileButton p={p} customerId={customerId} refresh={()=>setRevision(v=>v+1)}/>}
      {p.v53_case&&<SandboxVoid p={p} customerId={customerId} refresh={()=>setRevision(v=>v+1)}/>}
      {p.v53_validation_closed_at&&<div role="status">Validation error reconciled; original result retained. Not a successful decline certification test.</div>}
      {!p.v53_validation_closed_at&&p.status === 'review_required' && <div role="status">Reconciliation required. Verify with Datafast before any further charge.</div>}
      {(!p.v53_validation_closed_at&&(p.status==='review_required'||(p.environment==='production'&&p.provider_payment_id&&['paid','verified','activated'].includes(p.status)&&p.remaining_cents>0)))&&<CaseForm p={p} customerId={customerId} refresh={()=>setRevision(v=>v+1)}/>}
      {p.cases?.map(c=><div key={c.id}>{c.action==='refund_request'?`Refund requested: USD ${(Number(c.amount_cents)/100).toFixed(2)} (not refunded)`:'Reconciliation note'} · {new Date(c.created_at).toLocaleString()} · {c.note}</div>)}
    </details>)}
    {state.data?.truncated && <div>Showing latest 100 transactions.</div>}
  </div>;
}
