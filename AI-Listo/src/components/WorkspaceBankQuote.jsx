import { useEffect, useRef, useState } from "react";
import workspaceApi from "../api/workspaceApi";
export default function WorkspaceBankQuote({ workspaceId, onActivated, onCancel }) {
  const [quote,setQuote]=useState(null), [order,setOrder]=useState(null), [transfer,setTransfer]=useState(null), [bank,setBank]=useState(null), [reference,setReference]=useState(''), [error,setError]=useState(''), [busy,setBusy]=useState(false);
  const [receipt,setReceipt]=useState(null);
  const lock=useRef(false), requestKey=useRef(null), trackedOrder=useRef(null), draftRequest=useRef(null);
  const money=value=>value==null||!Number.isFinite(Number(value))?'Not yet confirmed':`$${Number(value).toFixed(2)}`;
  const cents=value=>Number.isSafeInteger(value)?money(value/100):'Not yet confirmed';
  async function refresh(){
    const q=await workspaceApi.getBankQuote(workspaceId);
    setQuote(q);
    
    const orders=await workspaceApi.listBankOrders();
    const existing=orders.find(o=>o.id===trackedOrder.current) || orders.find(o=>o.workspace_type===workspaceId && ['draft','awaiting_transfer','pending_review','paid_pending_setup','rejected'].includes(o.status));
    if(existing) trackedOrder.current=existing.id;
    setQuote(q);setOrder(existing||null);setTransfer(null);setBank(null);
    if(existing?.bank_transfer_id && existing.canReadTransfer){const t=await workspaceApi.getBankTransfer(existing.bank_transfer_id);setTransfer(t);if(t.accessActivated && t.workspaceInstanceId){await onActivated?.(t.workspaceInstanceId);return;}if(q.canPurchase && ['awaiting_transfer','rejected'].includes(t.status))setBank(await workspaceApi.getBankDetails());}
  }
  useEffect(()=>{refresh().catch(e=>setError(e.status===404?'Workspace billing API is unavailable (404). Check that the current backend is deployed.':e.message||'Unable to load billing information.'));},[workspaceId]);
  async function run(action){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await action();}catch(e){setError(e.message||'Request failed. Please refresh before retrying.');}finally{lock.current=false;setBusy(false);}}
  const canPurchase=quote?.canPurchase===true && quote.providerConfirmed===true && quote.provider==='ecuador_bank' && !!quote.quoteId && Number.isSafeInteger(quote.amountDueTodayCents) && quote.amountDueTodayCents>=0 && quote.amountDueToday===quote.amountDueTodayCents/100 && Number.isFinite(Date.parse(quote.nextBillingDate)) && Date.parse(quote.quoteExpiresAt)>Date.now();
  async function prepareDraft(){if(order||quote?.provider!=='ecuador_bank')return;await run(async()=>{requestKey.current ||= crypto.randomUUID();const q=await workspaceApi.createBillingQuote(workspaceId,requestKey.current);if(!q.quoteId||q.workspaceId!==workspaceId||q.provider!=='ecuador_bank'||Date.parse(q.quoteExpiresAt)<=Date.now())throw new Error('Invalid bank quote');draftRequest.current ||= crypto.randomUUID();const draft=await workspaceApi.createBankDraft(workspaceId,draftRequest.current,q.quoteId);trackedOrder.current=draft.id;setOrder(draft);await refresh();});}
  async function purchase(){if(!canPurchase||!order||order.status!=='draft'||order.paymentEnabled!==true)return;await run(async()=>{const t=await workspaceApi.createBankTransfer(order.id);setTransfer(t);setBank(await workspaceApi.getBankDetails());});}
  async function confirm(){if(!transfer||!['awaiting_transfer','rejected'].includes(transfer.status)||reference.trim().length<4||!receipt)return;await run(async()=>{setTransfer(await workspaceApi.confirmWorkspaceReceipt(transfer.id,reference.trim(),receipt));await refresh();});}
  useEffect(()=>{if(!order || !['pending_review','paid_pending_setup'].includes(order.status))return;const timer=setInterval(()=>{if(!lock.current)run(refresh);},15000);return ()=>clearInterval(timer);},[order?.id,order?.status,workspaceId]);
  const pending=['pending_review','paid_pending_setup'].includes(order?.status)||transfer?.status==='pending_review'||transfer?.status==='verified'&&order?.status!=='active';
  return <>
    <div className="crm-workspace-quote-intro"><strong>$67/month — Unlimited AI included</strong><p>Bank transfer only. Monthly renewal requires admin approval; no automatic debit.</p></div>
    <dl className="crm-workspace-quote-grid">
      {[["Monthly subtotal (before tax)",cents(quote?.recurringSubtotalCents)],["Estimated full month incl. IVA",cents(quote?.estimatedFullMonthTotalCents)],["Initial subtotal",cents(quote?.initialSubtotalCents)],["Proration adjustment",cents(quote?.prorationCents)],["Initial tax",cents(quote?.taxCents)],["Next billing date",quote?.providerConfirmed===true&&quote.nextBillingDate?quote.nextBillingDate:'Not yet confirmed']].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>
    <div className="crm-workspace-quote-total"><strong>Due today</strong><strong>{quote?.providerConfirmed===true?cents(quote?.amountDueTodayCents):'Not yet confirmed'}</strong></div>
    <p className="crm-workspace-quote-note">Monthly estimate is not a payment request.</p>
    {error&&<p role="alert">{error}</p>}
    {!canPurchase&&<p role="status">{error ? 'Billing information is unavailable.' : quote?.reason||'Checking billing eligibility…'} Do not transfer money while checkout is unavailable.</p>}
    {!order&&quote?.provider==='ecuador_bank'&&!canPurchase&&<button type="button" disabled={busy} onClick={prepareDraft}>Prepare draft (no payment)</button>}
    {order?.status==='draft'&&<p role="status">Draft saved. No payment requested.</p>}
    {pending&&<p role="status">{order?.status==='paid_pending_setup'?'Payment approved; workspace setup pending. Do not pay again.':'Payment submitted or verified. Awaiting workspace activation.'}</p>}
    {transfer?.accessActivated&&<p role="status">Workspace activated. Use the workspace switcher to access it.</p>}

    {['awaiting_transfer','rejected'].includes(transfer?.status)&&<section>
      {canPurchase&&bank?.configured&&<>
      <p>Transfer amount: {money(transfer.amount)} USD</p><p>Payment reference: {transfer.reference}</p>
      {[["Bank",bank.bankName],["Account holder",bank.accountHolder],["Account type",bank.accountType],["Account number",bank.accountNumber],["RUC",bank.ruc]].map(([label,value])=><p key={label}>{label}: {value||'—'}</p>)}
      </>}
      <p>Only submit a receipt for a transfer already made. Do not send money while checkout is locked.</p>
      <label>Bank transaction reference <input value={reference} maxLength={120} onChange={e=>setReference(e.target.value)}/></label>
      <label>Transfer receipt (PDF, PNG, JPEG; max 5 MB) <input type="file" accept="application/pdf,image/png,image/jpeg" onChange={e=>{const f=e.target.files?.[0];if(f&&f.size<=5242880&&f.size>0&&['application/pdf','image/png','image/jpeg'].includes(f.type)){setReceipt(f);setError('');}else{setReceipt(null);setError('Select a valid receipt up to 5 MB');}}}/></label>
      <button type="button" disabled={busy||!receipt||reference.trim().length<4} onClick={confirm}>Submit transfer confirmation</button>
    </section>}
    <div className="crm-workspace-quote-actions">
    {!pending&&order?.status!=='active'&&(!transfer)&&<button type="button" disabled={busy||!canPurchase||order?.paymentEnabled!==true} className="crm-workspace-confirm" onClick={purchase}>Confirm and add</button>}
    <button type="button" disabled={busy} onClick={()=>run(refresh)}>Refresh billing status</button>
    <button type="button" autoFocus onClick={onCancel} onKeyDown={event=>{if(event.key==="Escape")onCancel?.();}}>Cancel</button>
    </div>
  </>;
}
