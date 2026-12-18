import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { CreditCard, RefreshCw } from "lucide-react";
import { useAuth } from "../../context/AuthContext";
import apiClient from "../../api/apiClient";
import WorkspaceBankBilling from "../../components/WorkspaceBankBilling";
import DatafastAutoRenewal from "./DatafastAutoRenewal";
import SeatBankCheckout from "../team/components/SeatBankCheckout";
import NuveiAccountCard from "./NuveiAccountCard";
import "./account-reference.css";

const statusLabel = value => String(value||"").replace(/[_-]/g," ").replace(/\b\w/g,c=>c.toUpperCase());
const badgeClass = status=>["active","trialing","paid","succeeded","success"].includes(status)?"car-good":["past_due","suspended","refund_pending","partially_refunded"].includes(status)?"car-warn":"car-neutral";
function currency(value,code,locale){
  if(value==null||value===""||!Number.isFinite(Number(value))||!code)return "—";
  const amount=Number(value);
  try{return new Intl.NumberFormat(locale,{style:"currency",currency:code,minimumFractionDigits:Number.isInteger(amount)?0:2,maximumFractionDigits:2}).format(amount);}
  catch{return "—";}
}
function date(value,locale){
  if(!value)return "—";
  const d=new Date(value);return Number.isNaN(d.getTime())?"—":d.toLocaleDateString(locale,{month:"short",day:"numeric",year:"numeric"});
}
const providers={nuvei:"Nuvei",datafast:"Datafast",paddle:"Paddle",ecuador_bank:"Bank transfer",manual:"Manual payment",stripe:"Stripe"};

function BillingPage({user}){
  const {t,i18n}=useTranslation(), navigate=useNavigate();
  const lang=i18n.language||"en", bt=(key,fallback)=>t("account.billing."+key,{defaultValue:fallback});
  const [summary,setSummary]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(""),[notice,setNotice]=useState("");
  const [cardOpen,setCardOpen]=useState(false),[portalBusy,setPortalBusy]=useState(false),[seatCheckout,setSeatCheckout]=useState(false);
  const request=useRef(0),live=useRef(true);
  const load=useCallback(async()=>{
    const seq=++request.current;setLoading(true);setError("");
    try{
      const data=await apiClient.request("/subscriptions/account/summary");
      if(!live.current||seq!==request.current)return;
      if(typeof data?.canView!=="boolean")throw new Error("Could not load account billing.");
      setSummary(data);
    }catch(e){if(live.current&&seq===request.current){setSummary(null);setError(e.message||"Could not load account billing.");}}
    finally{if(live.current&&seq===request.current)setLoading(false);}
  },[]);
  useEffect(()=>{live.current=true;load();return()=>{live.current=false;request.current++;};},[load]);
  const sub=summary?.subscription, method=summary?.paymentMethod, invoices=summary?.invoices||[];
  const paymentName=method?.brand?statusLabel(method.brand):providers[method?.provider]||statusLabel(method?.provider);
  const price=sub?.price;
  async function updateCard(){
    if(!summary?.canManage||!method?.updateMode)return;
    if(method.updateMode==="nuvei"){setCardOpen(true);return;}
    setPortalBusy(true);setError("");
    try{
      const res=await apiClient.request("/subscriptions/account/card-portal",{method:"POST"});
      const url=new URL(res.url);
      if(url.protocol!=="https:"||!/(^|\.)paddle\.com$/i.test(url.hostname)||url.username||url.password)throw new Error("Could not verify the payment portal.");
      if(live.current)window.location.assign(url.href);
    }catch(e){if(live.current)setError(e.message||"Could not open payment portal.");}
    finally{if(live.current)setPortalBusy(false);}
  }
  return <div className="crm-account-reference car-billing">
    <h1>{bt("pageTitle","Billing")}</h1>
    {error&&<div className="car-message car-error" role="alert">{error} <button className="car-link" onClick={load}><RefreshCw size={14}/> Retry</button></div>}
    {notice&&<div className="car-message car-success" role="status">{notice}</div>}
    {loading?<div className="car-card car-muted" role="status">{t("common.loading")}</div>:summary&&!summary.canView?<div className="car-card car-muted">{summary.reason==="permission"?bt("permissionRequired","You do not have permission to view billing for this account. Contact the account owner."):bt("noBillingAccount","No CRM billing account is assigned to this user.")}</div>:summary?.canView&&<>
      <section className="car-card">
        <h2>{bt("subscription","Subscription")}</h2>
        {sub?<><div className="car-subscription-main">
          <div className="car-plan-name"><strong>{/^Cortexa Agentic CRM/i.test(sub.name||"")?sub.name:("Cortexa Agentic CRM"+(sub.name?" · "+sub.name:""))}</strong>{sub.status&&<span className={"car-badge "+badgeClass(sub.status)}>{statusLabel(sub.status)}</span>}</div>
          <div className="car-price"><strong>{currency(price?.amount,price?.currency,lang)}{price?.cycle&&<span> / {price.cycle==="annual"?bt("year","year"):price.cycle==="monthly"?bt("month","month"):price.cycle}</span>}</strong>{price?.basis==="subtotal"&&<small>Before tax</small>}{price?.basis==="recorded"&&<small>Last recorded payment</small>}{price?.basis==="catalog"&&<small>Catalog price</small>}{!price&&<small>Price unavailable</small>}</div>
        </div>
        <div className="car-included"><span className="car-muted">{bt("includedHeading","Included")}</span><span className="car-vline"/><span>{sub.includedWorkspaceCount??"—"} {sub.includedWorkspaceCount===1?bt("workspaceSingular","workspace"):bt("workspacePlural","workspaces")}</span><span className="car-vline"/><span>{sub.seatLimit??"—"} {sub.seatLimit===1?bt("userSingular","user"):bt("userPlural","users")}</span></div></>:<p className="car-muted">{bt("noPlan","No plan selected")}</p>}
      </section>
      <section className="car-card">
        <h2>{bt("paymentMethodLabel","Payment method")}</h2>
        {method?<div className="car-payment-main"><div className="car-payment-details">
          <span className="car-card-logo">{method.brand?String(method.brand).toUpperCase():<CreditCard size={23}/>}</span>
          <span>{paymentName||"Payment method"}{method.last4?" ending in "+method.last4:""}</span>
          {method.onFile?<span className="car-badge car-good">{bt("onFile","On file")}</span>:method.lastUsed?<span className="car-badge car-neutral">Last used</span>:null}
          </div>{summary.canManage&&method.updateMode&&<button className="car-button car-outline" onClick={updateCard} disabled={portalBusy}>{portalBusy?t("common.loading"):bt("updateCard","Update card")}</button>}</div>:<p className="car-muted">{bt("noPaymentMethod","No payment method on file.")}</p>}
      </section>
      <section className="car-card">
        <h2>{bt("invoices","Invoices")}</h2>
        {!invoices.length?<p className="car-muted">{bt("emptyInvoices","No invoices yet.")}</p>:<><div className="car-invoice-scroll"><table className="car-invoices"><thead><tr><th>{bt("invoiceReference","Invoice / payment reference")}</th><th>Date</th><th>Amount</th><th>Status</th></tr></thead><tbody>{invoices.map(item=><tr key={item.id}><td>{item.invoiceNumber||item.reference||"—"}</td><td>{date(item.date,lang)}</td><td>{currency(item.amount,item.currency,lang)}</td><td><span className={"car-badge "+badgeClass(item.status)}>{statusLabel(item.status)}</span></td></tr>)}</tbody></table></div>{invoices.some(i=>!i.invoiceNumber)&&<p className="car-muted car-small">Payment references are shown where an invoice number is unavailable.</p>}{invoices.length===100&&<p className="car-muted car-small">Latest 100 records.</p>}</>}
      </section>
      {summary.canManage&&summary.teamId&&sub&&<details className="car-billing-management"><summary>{bt("manageBilling","Manage billing and users")}</summary><div className="car-card"><WorkspaceBankBilling teamId={summary.teamId}/><DatafastAutoRenewal teamId={summary.teamId}/><div className="car-management-actions"><button className="car-button car-outline" onClick={()=>navigate("/dashboard/team/members")}>{bt("manageUsers","Manage users")}</button><button className="car-button car-outline" onClick={()=>setSeatCheckout(v=>!v)}>Add seat via bank transfer</button></div>{seatCheckout&&<SeatBankCheckout teamId={summary.teamId} onClose={()=>{setSeatCheckout(false);load();}}/>}</div></details>}
    </>}
    {cardOpen&&method?.updateMode==="nuvei"&&<NuveiAccountCard user={user} method={method} onClose={()=>setCardOpen(false)} onUpdated={message=>{setCardOpen(false);setNotice(message);load();}}/>}
  </div>;
}
export default function Billing(){const{user}=useAuth();return user?.id?<BillingPage key={user.id+":"+String(user.teamId??user.team_id??"")} user={user}/>:null;}
