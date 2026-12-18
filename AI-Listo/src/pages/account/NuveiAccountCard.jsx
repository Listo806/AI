import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import apiClient from "../../api/apiClient";
import { fetchNuveiConfig, nuveiListCards, nuveiSaveToken } from "../../api/nuveiApi";
import { mountNuveiForm } from "../checkout/nuveiSdk";

export default function NuveiAccountCard({user,method,onClose,onUpdated}) {
  const {i18n,t}=useTranslation();
  const [cards,setCards]=useState([]),[selected,setSelected]=useState(""),[adding,setAdding]=useState(false);
  const [busy,setBusy]=useState(false),[ready,setReady]=useState(false),[error,setError]=useState(""),[confirmed,setConfirmed]=useState(false);
  const [reload,setReload]=useState(0),[loaded,setLoaded]=useState(false);
  const sdk=useRef(null),live=useRef(true),dialog=useRef(null);
  useEffect(()=>{live.current=true;dialog.current?.focus();return()=>{live.current=false;};},[]);
  useEffect(()=>{let current=true;setLoaded(false);nuveiListCards().then(res=>{if(current){setCards(Array.isArray(res?.cards)?res.cards:[]);setLoaded(true);}}).catch(e=>{if(current)setError(e.message);});return()=>{current=false;};},[reload]);
  useEffect(()=>{
    if(!adding)return;
    let current=true;setReady(false);sdk.current=null;
    (async()=>{
      try{
        const config=await fetchNuveiConfig();
        if(!current)return;
        if(!config?.enabled||!config.clientAppCode||!config.clientAppKey)throw new Error("Secure card entry is unavailable.");
        const form=await mountNuveiForm({containerSelector:"#account-card-tokenize",environment:config.environment,appCode:config.clientAppCode,appKey:config.clientAppKey,user,locale:(i18n.language||"en").split("-")[0],onIncomplete:()=>{if(current){setBusy(false);setError("Please complete the card details.");}}});
        if(!current){form.done.catch(()=>{});return;}
        sdk.current=form;
        form.done.then(async data=>{
          if(!current)return;
          if(data.token){
            const result=await nuveiSaveToken(data);
            if(!current)return;
            if(!result?.cardId)throw new Error("Card could not be saved.");
            setSelected(result.cardId);
          }else if(!data.reuseSavedCard)throw new Error("Card could not be saved.");
          setBusy(false);setAdding(false);setReload(n=>n+1);setError("");
        }).catch(e=>{if(current){setError(e.message||"Card could not be saved.");setBusy(false);setAdding(false);}}).finally(()=>{if(current)setBusy(false);});
        const available=await form.ready;
        if(current){setReady(available);if(!available)setError("Secure card entry timed out. Try again.");}
      }catch(e){if(current)setError(e.message);}
    })();
    return()=>{current=false;sdk.current=null;};
  },[adding,user.id,user.email,i18n.language]);
  useEffect(()=>{const key=e=>{if(e.key==="Escape"&&!busy)onClose();};window.addEventListener("keydown",key);return()=>window.removeEventListener("keydown",key);},[busy,onClose]);
  async function update(){
    if(!selected||busy||method.retryOnUpdate&&!confirmed)return;
    setBusy(true);setError("");
    try{
      const res=await apiClient.request("/subscriptions/account/nuvei-card",{method:"POST",body:JSON.stringify({cardId:selected,confirmRetry:confirmed})});
      if(!res?.ok)throw new Error("Card update was not confirmed.");
      if(live.current)onUpdated(method.retryOnUpdate?(res.message||"Card updated. Check the current payment status."):"Card updated.");
    }catch(e){if(live.current)setError(e.message||t("common.error"));}
    finally{if(live.current)setBusy(false);}
  }
  return <div className="car-modal-overlay"><section ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="car-update-title" className="car-modal">
    <div className="car-modal-heading"><h2 id="car-update-title">Update card</h2><button type="button" className="car-icon-button" aria-label="Close" onClick={onClose} disabled={busy}><X size={20}/></button></div>
    {error&&<div role="alert" className="car-message car-error">{error}</div>}
    {adding?<><div id="account-card-tokenize" style={{minHeight:150}}/><div className="car-actions"><button className="car-button car-outline" disabled={busy} onClick={()=>setAdding(false)}>Back</button><button className="car-button" disabled={!ready||busy} onClick={()=>{setError("");setBusy(true);if(!sdk.current?.submit()){setBusy(false);setError("Could not submit the secure card form.");}}}>Save card</button></div></>:
    <>
      {!loaded?<p className="car-muted">{t("common.loading")}</p>:cards.length?<div className="car-card-options">{cards.map(card=><label key={card.id}><input type="radio" name="billing-card" checked={selected===card.id} onChange={()=>setSelected(card.id)} disabled={busy}/><strong>{card.brand||"Card"}</strong> {card.last4? "•••• "+card.last4:""}</label>)}</div>:<p className="car-muted">No saved cards.</p>}
      <button type="button" className="car-link" disabled={busy} onClick={()=>{setAdding(true);setError("");}}>+ Add a card</button>
      {method.retryOnUpdate&&<label className="car-retry"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> Updating this card may immediately retry an overdue payment. I confirm.</label>}
      <div className="car-actions"><button className="car-button car-outline" onClick={onClose} disabled={busy}>Cancel</button><button className="car-button" onClick={update} disabled={!loaded||!cards.some(c=>c.id===selected)||busy||(method.retryOnUpdate&&!confirmed)}>{busy?"Updating…":"Update card"}</button></div>
    </>}
  </section></div>;
}
