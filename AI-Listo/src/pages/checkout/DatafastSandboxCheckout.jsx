import React, { useEffect, useRef, useState } from 'react';
import apiClient from '../../api/apiClient';

// Deliberately isolated from the live card and bank checkout flows.
export default function DatafastSandboxCheckout({planKey,billing,source,userId}) {
  const [production,setProduction]=useState(false);
  const [quote,setQuote]=useState(null);
  const [phase2,setPhase2]=useState(false);
  const [payer,setPayer]=useState({billingCountry:'EC',shippingCountry:'EC'});
  const [enabled,setEnabled] = useState(false);
  const [tokenization,setTokenization] = useState(false);
  const [methods,setMethods] = useState([]);
  const [savedMethodId,setSavedMethodId] = useState('');
  const [saveCard,setSaveCard] = useState(false);
  const [removing,setRemoving] = useState(false);
  const [consent,setConsent] = useState(false);
  const [order,setOrder] = useState(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const lock = useRef(false);
  useEffect(() => {
    let alive=true;
    setProduction(false);setQuote(null);setPhase2(false);setPayer({billingCountry:'EC',shippingCountry:'EC'});setEnabled(false);setTokenization(false);setMethods([]);setSavedMethodId('');setSaveCard(false);
    if (userId) apiClient.request('/datafast/availability').then(async r=>{if(!alive)return;setEnabled(r?.enabled===true);setProduction(r?.production===true);setPhase2(r?.phase2===true);setTokenization(r?.tokenization===true);if(r?.tokenization){const list=await apiClient.request('/datafast/registrations');if(alive)setMethods(Array.isArray(list)?list:[]);}}).catch(()=>{if(alive)setError('Saved methods unavailable');});
    return ()=>{alive=false;};
  },[userId]);
  useEffect(()=>{let alive=true;setQuote(null);setConsent(false);if(production&&userId)apiClient.request(`/datafast/quote?plan=${encodeURIComponent(planKey)}&billing=${encodeURIComponent(billing)}`).then(q=>{if(alive)setQuote({...q,planKey,billing});}).catch(()=>{if(alive)setError('Live quote unavailable');});return()=>{alive=false;};},[production,userId,planKey,billing]);
  useEffect(()=>{
    if(!order)return;
    const url=new URL(order.widgetUrl);
    if(url.origin!==(order.environment==='production'?'https://eu-prod.oppwa.com':'https://eu-test.oppwa.com')||url.pathname!=='/v1/paymentWidgets.js'||url.searchParams.get('checkoutId')!==order.checkoutId){setError('Invalid sandbox widget URL');return;}
    const validation=document.createElement('script');
    const widget=document.createElement('script');
    let alive=true;
    validation.src='https://www.datafast.com.ec/js/dfAdditionalValidations1.js';
    validation.onload=()=>{if(alive){widget.src=url.href;document.body.appendChild(widget);}};
    validation.onerror=widget.onerror=()=>{if(alive)setError('Payment widget unavailable. Contact support before retrying.');};
    const previousOptions=window.wpwlOptions;
    const options={...previousOptions,onReady:function(...args){
      if(typeof previousOptions?.onReady==='function')previousOptions.onReady.apply(this,args);
      if(!alive||!order.saveCard)return;
      const form=document.querySelector('form.wpwl-form-card');
      if(!form)return;
      let field=form.querySelector('input[name="createRegistration"]');
      if(!field){field=document.createElement('input');field.type='checkbox';field.name='createRegistration';const label=document.createElement('label');label.append(field,document.createTextNode(' Save this test card'));const button=form.querySelector('.wpwl-button');if(button)button.before(label);else form.append(label);}
      field.checked=true;
    }};
    window.wpwlOptions=options;
    document.body.appendChild(validation);
    return ()=>{alive=false;validation.remove();widget.remove();if(window.wpwlOptions===options)window.wpwlOptions=previousOptions;};
  },[order]);
  if(!enabled||source==='trial')return null;
  async function start(){
    if(lock.current||!consent||removing||(production&&(!quote||quote.planKey!==planKey||quote.billing!==billing)))return;
    lock.current=true;setBusy(true);
    try{setOrder(await apiClient.request('/datafast/checkout',{method:'POST',body:JSON.stringify({planKey,billing,source,consent:true,acceptedAmountCents:production?quote.amountCents:undefined,payer:phase2?payer:undefined,saveCard:tokenization&&saveCard&&!savedMethodId,savedMethodId:tokenization?savedMethodId||undefined:undefined})}));}
    catch(e){setError('Checkout unavailable or requires reconciliation. Contact support before retrying.');}
    finally{setBusy(false);setPayer({billingCountry:'EC',shippingCountry:'EC'});}
  }
  async function removeMethod(id){
    if(lock.current||removing||!window.confirm('Remove this saved test payment method?'))return;
    lock.current=true;setRemoving(true);
    try{await apiClient.request(`/datafast/registrations/${encodeURIComponent(id)}`,{method:'DELETE'});}
    catch{setError('Removal requires reconciliation. Contact support.');}
    finally{try{const list=await apiClient.request('/datafast/registrations');setMethods(Array.isArray(list)?list:[]);setSavedMethodId('');}catch{setError('Saved methods unavailable');}setRemoving(false);lock.current=false;}
  }
  return <section className="cxo-card" style={{marginTop:16}}>
    <h2>{production?'Datafast — Credit card':'Datafast — Sandbox certification'}</h2>
    <p>{production?'Live payment. Your subscription activates after verification.':'Test cards only. This does not activate a subscription or charge a live card.'}</p>
    {!order&&tokenization&&<div><label>Payment method <select value={savedMethodId} disabled={busy||removing} onChange={e=>setSavedMethodId(e.target.value)}><option value="">New test card</option>{methods.filter(m=>!m.disabled_at).map((m,i)=><option key={m.id} value={m.id}>Saved test card {i+1} ({new Date(m.created_at).toLocaleDateString()})</option>)}</select></label>{!savedMethodId&&<label><input type="checkbox" checked={saveCard} onChange={e=>setSaveCard(e.target.checked)}/> Allow saving this test card</label>}{methods.map((m,i)=><div key={m.id}>Saved test card {i+1} — {m.disabled_at?'Removal pending':new Date(m.created_at).toLocaleDateString()} <button type="button" disabled={busy||removing||!!m.disabled_at} onClick={()=>removeMethod(m.id)}>Remove</button></div>)}</div>}
    {!order&&phase2&&<fieldset disabled={busy}><legend>{production?'Payer information':'Phase 2 test payer information'}</legend><p>{production?'Enter your billing and service address.':'Use certification test data only. For SaaS, confirm the service address with Datafast.'}</p>{[['givenName','First name',48],['middleName','Middle name',50],['surname','Surname',48],['documentId','ID (10 characters)',10],['phone','Phone',25],['billingStreet','Billing address',100],['billingCountry','Billing country (ISO code)',2],['shippingStreet','Service / delivery address',100],['shippingCountry','Delivery country (ISO code)',2]].map(([key,label,max])=><label key={key} style={{display:'block'}}>{label}<input autoComplete="off" maxLength={max} value={payer[key]||''} onChange={e=>setPayer(old=>({...old,[key]:e.target.value}))}/></label>)}</fieldset>}
    {!order&&<><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> {production?`I agree to pay USD ${quote?(quote.amountCents/100).toFixed(2):'—'} for this ${billing} subscription.`:'I agree to run a sandbox test.'}</label><button type="button" className="cxo-pay" disabled={!consent||busy||removing||!!error||(production&&(!quote||quote.planKey!==planKey||quote.billing!==billing))} onClick={start}> {busy?'Preparing…':production?'Open secure checkout':'Open test checkout'}</button></>}
    {order&&<><p>{production?'Payment amount':'Certification amount'}: USD {order.amount}</p><form action={`${window.location.origin}/checkout/success?datafast=${encodeURIComponent(order.id)}`} className="paymentWidgets" data-brands={order.brands}></form></>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}
