import React, { useEffect, useRef, useState } from 'react';
import { CreditCard, ShieldCheck } from 'lucide-react';
import apiClient from '../../api/apiClient';
import { UUID, defaultPayer, readPending, markPending, pendingKey, validQuote, validatePayer,
  validateWidgetOrder, blockedReason, safePreclaimRejection, e2eDependency } from './datafastCheckoutFlow.mjs';
import './datafastCheckout.css';
import {installV53CardholderGuard} from './datafastCardholderValidation.mjs';

export const words = {
  es: {
    title:'Pago con Datafast',sandbox:'Sandbox · Pruebas',live:'Pago con tarjeta',
    test:'Usa únicamente las tarjetas de prueba autorizadas por Datafast. No se activará una suscripción real.',
    prod:'Tu suscripción se activa únicamente después de verificar el pago en el servidor.',
    payer:'Datos del pagador',testPayer:'Introduce los datos de certificación proporcionados por Datafast.',
    first:'Nombre',middle:'Segundo nombre',surname:'Apellido',type:'Tipo de documento',doc:'Número de documento',phone:'Teléfono',
    street:'Dirección de facturación',country:'País de facturación (ISO)',service:'Dirección del servicio',delivery:'País del servicio (ISO)',
    method:'Método de pago',newCard:'Nueva tarjeta de prueba',saved:'Tarjeta de prueba guardada',remove:'Eliminar',removing:'Eliminando…',
    removePending:'Eliminar requiere revisión',confirmRemove:'¿Eliminar este método de pago de prueba?',save:'Autorizo guardar esta tarjeta de prueba de forma segura.',
    hostedSave:'Guardar esta tarjeta de prueba',terms:'Acepto los',termsLink:'Términos y condiciones',and:'y la',privacy:'Política de privacidad',
    certify:'y autorizo esta transacción de prueba.',liveAgree:'y autorizo el importe indicado para esta suscripción.',
    open:'Abrir pago de prueba',pay:'Abrir pago seguro',preparing:'Preparando…',net:'Subtotal',tax:'IVA',total:'Total',testAmount:'Importe de certificación',
    loading:'Cargando el formulario de pago…',ready:'Introduce la tarjeta en el formulario alojado por Datafast.',status:'Verificar estado del pago',
    pending:'Hay una operación de Datafast pendiente. Verifica su estado antes de realizar otro pago.',
    unknown:'No se conoce el resultado de la creación del checkout. Contacta con soporte para conciliarlo antes de volver a intentar.',
    expired:'El formulario ha superado su tiempo de uso. Verifica el resultado: el vencimiento no prueba que el pago haya fallado.',
    widget:'No se pudo cargar o validar el formulario alojado. No vuelvas a iniciar el pago; verifica el estado.',
    validationInactive:'El script adicional de Datafast no está disponible; la prueba Sandbox continúa con el formulario alojado.',
    validationScript:'No se pudo cargar dfAdditionalValidations1.js. Verifica el estado del pago.',
    validationTimeout:'dfAdditionalValidations1.js no terminó de cargar a tiempo. Verifica el estado del pago.',
    widgetScript:'No se pudo cargar paymentWidgets.js. Revisa Network y Console; verifica el estado del pago.',
    widgetTimeout:'paymentWidgets.js no terminó de cargar a tiempo. Verifica el estado del pago.',
    widgetInit:'paymentWidgets.js se cargó, pero el formulario no confirmó su inicialización. Revisa Network y Console; verifica el estado del pago.',
    widgetConsent:'No se pudo inicializar el consentimiento de la tarjeta guardada. Verifica el estado del pago.',
    quote:'No se pudo obtener la cotización del servidor. No se iniciará ningún pago.',methods:'No se pudieron cargar las tarjetas guardadas. Recarga la página antes de continuar.',
    blocked:'Bloqueado',session:'La sesión expiró. Inicia sesión de nuevo.',permission:'El usuario no tiene acceso al checkout de certificación.',
    payerError:'Revisa los datos del pagador requeridos por Datafast.',connection:'La configuración o conexión de Datafast no está disponible. El administrador debe revisar el entorno y las credenciales.',
    conflict:'Hay un checkout o suscripción que requiere revisión. No vuelvas a pagar.',storage:'No se puede guardar el estado del checkout en esta sesión. Habilita el almacenamiento de sesión antes de pagar.',
    unsupported:'Datafast admite aquí únicamente suscripciones regulares mensuales o anuales.',
    unavailable:'Datafast no está habilitado para esta cuenta. Confirma las variables de Sandbox y la lista de usuarios de prueba con el administrador.',
    contact:'Contactar con soporte',cardOnly:'Los datos de la tarjeta se introducen únicamente en Datafast.',
  },
  en: {
    title:'Pay with Datafast',sandbox:'Sandbox · Test only',live:'Card payment',
    test:'Use only official Datafast test cards. No live subscription will be activated.',
    prod:'Your subscription activates only after server-side payment verification.',
    payer:'Payer information',testPayer:'Enter the certification test data supplied by Datafast.',
    first:'First name',middle:'Middle name',surname:'Surname',type:'Document type',doc:'Document number',phone:'Phone',
    street:'Billing address',country:'Billing country (ISO)',service:'Service address',delivery:'Service country (ISO)',
    method:'Payment method',newCard:'New test card',saved:'Saved test card',remove:'Remove',removing:'Removing…',
    removePending:'Removal requires review',confirmRemove:'Remove this test payment method?',save:'I consent to securely saving this test card.',
    hostedSave:'Save this test card',terms:'I agree to the',termsLink:'Terms & conditions',and:'and the',privacy:'Privacy policy',
    certify:'and authorize this sandbox test.',liveAgree:'and authorize the displayed amount for this subscription.',
    open:'Open test checkout',pay:'Open secure checkout',preparing:'Preparing…',net:'Subtotal',tax:'VAT',total:'Total',testAmount:'Certification amount',
    loading:'Loading the hosted payment form…',ready:'Enter the card in the Datafast-hosted form.',status:'Verify payment status',
    pending:'A Datafast checkout is unresolved. Verify its status before starting another payment.',
    unknown:'Checkout creation has an uncertain outcome. Contact support to reconcile it before retrying.',
    expired:'The form has reached its expiry. Verify the result: expiry is not evidence of failure.',
    widget:'The hosted form could not be loaded or validated. Do not start a second payment; verify its status.',
    validationInactive:'The additional Datafast script is unavailable; the hosted Sandbox test continues.',
    validationScript:'dfAdditionalValidations1.js could not load. Verify the payment status.',
    validationTimeout:'dfAdditionalValidations1.js did not finish loading in time. Verify the payment status.',
    widgetScript:'paymentWidgets.js could not load. Check Network and Console; verify the payment status.',
    widgetTimeout:'paymentWidgets.js did not finish loading in time. Verify the payment status.',
    widgetInit:'paymentWidgets.js loaded, but the form did not confirm initialization. Check Network and Console; verify the payment status.',
    widgetConsent:'Saved-card consent could not be initialized. Verify the payment status.',
    quote:'The server quote is unavailable. No payment will be started.',methods:'Saved methods are unavailable. Reload before continuing.',
    blocked:'Blocked',session:'The session expired. Sign in again.',permission:'This user does not have certification checkout access.',
    payerError:'Review the payer details required by Datafast.',connection:'Datafast configuration or connection is unavailable. Ask the administrator to check the environment and credentials.',
    conflict:'An existing checkout or subscription requires reconciliation. Do not pay again.',storage:'Session checkout-state storage is unavailable. Enable session storage before paying.',
    unsupported:'Datafast here supports regular monthly or annual subscriptions only.',
    unavailable:'Datafast is not enabled for this account. Ask the administrator to confirm the sandbox flags and tester allowlist.',
    contact:'Contact support',cardOnly:'Enter card details only in Datafast.',
  },
};
const formatCents = cents => (cents/100).toFixed(2);
const allowedPlan = (plan,billing,source) => ['solo','business','scale'].includes(plan)&&['monthly','annual'].includes(billing)&&source!=='trial';

export function PayerFields({payer,setPayer,disabled,t,phase2}) {
  if(!phase2)return null;
  const fields=[['givenName',t.first,48,3],['middleName',t.middle,50,2],['surname',t.surname,48,3],
    ['documentId',t.doc,payer.documentType==='RUC'?13:10,1],['phone',t.phone,25,7],
    ['billingStreet',t.street,100,1,true],['billingCountry',t.country,2,2],
    ['shippingStreet',t.service,100,1,true],['shippingCountry',t.delivery,2,2]];
  const update=(key,value)=>setPayer(old=>({...old,[key]:value}));
  return <fieldset className="df-fieldset" disabled={disabled}><legend>{t.payer}</legend><div className="df-grid">
    {fields.slice(0,3).map(([key,label,max,min])=><label key={key}>{label}<input name={key} autoComplete="off" required minLength={min} maxLength={max} value={payer[key]||''} onChange={e=>update(key,e.target.value)}/></label>)}
    <label>{t.type}<select value={payer.documentType} onChange={e=>setPayer(old=>({...old,documentType:e.target.value,documentId:''}))}><option value="IDCARD">IDCARD</option><option value="RUC">RUC (EC)</option></select></label>
    {fields.slice(3).map(([key,label,max,min,wide])=><label key={key} className={wide?'df-span':undefined}>{label}<input name={key} autoComplete="off" required minLength={min} maxLength={max} inputMode={key==='phone'?'tel':undefined} value={payer[key]||''} onChange={e=>update(key,key.endsWith('Country')?e.target.value.toUpperCase():e.target.value)}/></label>)}
  </div></fieldset>;
}

export function HostedWidget({order,resultUrl,t,locale,onFault,compactPayLabel}) {
  const hostRef=useRef(null);
  const [ready,setReady]=useState(false);
  const [validationUnavailable,setValidationUnavailable]=useState(false);
  const onFaultRef=useRef(onFault);
  onFaultRef.current=onFault;
  useEffect(()=>{
    const host=hostRef.current;
    if(!host)return;
    let alive=true,readyFlag=false,widgetLoaded=false,widgetRequested=false;
    // Datafast confirmed the documented additional script is currently inactive.
    // Only Phase 2 Sandbox may continue without it; production and Phase 1 stay strict.
    const optionalValidation=order.environment==='sandbox'&&order.phase===2;
    setReady(false);setValidationUnavailable(false);
    const consentInitialized=new WeakSet();
    const validation=document.createElement('script'),widget=document.createElement('script');
    const previous=window.wpwlOptions;
    const cardholderGuard=optionalValidation&&['decline','approval_a','approval_b','tokenized'].includes(order.v53Case)?installV53CardholderGuard(host,locale):null;
    const fail=reason=>{
      if(!alive)return;
      alive=false;window.clearTimeout(timer);host.inert=true;setReady(false);
      validation.remove();widget.remove();cardholderGuard?.dispose();onFaultRef.current(reason);
    };
    const timer=window.setTimeout(()=>{
      if(!readyFlag)fail(!widgetRequested?'validationTimeout':widgetLoaded?'widgetInit':'widgetTimeout');
    },20000);
    const options={style:'card',locale,onReady(){
      if(!alive)return;
      // Only touch registration consent controls inside this widget here.
      const form=host.querySelector('form.wpwl-form-card');
      const inputs=host.querySelectorAll('input[name="createRegistration"]');
      if(order.saveCard){
        if(!form){fail('widgetConsent');return;}
        let field=form.querySelector('input[name="createRegistration"]');
        if(!field){
          field=document.createElement('input');field.type='checkbox';field.name='createRegistration';
          const label=document.createElement('label');label.className='df-registration';label.append(field,document.createTextNode(t.hostedSave));
          const button=form.querySelector('.wpwl-button');
          if(button)button.before(label);else form.append(label);
        }
        if(field.type!=='checkbox'){fail('widgetConsent');return;}
        // User granted pre-checkout permission. Require an explicit checkbox in the hosted form as well.
        if(!consentInitialized.has(field)){field.checked=false;consentInitialized.add(field);}
        field.value='true';
        field.disabled=false;
        for(const other of inputs)if(other!==field){other.checked=false;other.disabled=true;}
      }else{
        for(const input of inputs){input.checked=false;input.disabled=true;}
      }
      // v54 only: keep the provider's own submit control and localize its price label.
      // No replacement PAN/CVC inputs, synthetic submission, or interception of card data.
      if(compactPayLabel){
        const pay=form?.querySelector('.wpwl-button-pay');
        if(!pay){fail('widgetInit');return;}
        if(pay.tagName==='INPUT')pay.value=compactPayLabel;else pay.textContent=compactPayLabel;
      }
      readyFlag=true;window.clearTimeout(timer);host.inert=false;setReady(true);
    }};
    // Provider-documented Phase 2 callback, independent of inactive additional JS.
    if(cardholderGuard)options.onBeforeSubmitCard=()=>alive&&readyFlag&&cardholderGuard.validate();
    host.inert=true;
    window.wpwlOptions=options;
    validation.src=order.additionalValidationsUrl;
    widget.src=order.widgetUrl;
    validation.async=true;widget.async=true;
    validation.referrerPolicy='no-referrer';widget.referrerPolicy='no-referrer';
    widget.onerror=()=>fail('widgetScript');
    widget.onload=()=>{if(alive)widgetLoaded=true;};
    validation.onerror=()=>{
      if(!alive)return;
      if(optionalValidation){
        setValidationUnavailable(true);
        // No checkout ID, credentials or payer/card data in diagnostics.
        console.warn('[Datafast Phase 2 Sandbox] Additional validation script unavailable; hosted widget continues.');
      }else fail('validationScript');
    };
    const requestWidget=()=>{
      if(!alive||widgetRequested)return;
      widgetRequested=true;document.body.appendChild(widget);
    };
    validation.onload=()=>{if(!optionalValidation)requestWidget();};
    document.body.appendChild(validation);
    // Request the hosted widget independently, even if validation hangs or returns 404.
    if(optionalValidation)requestWidget();
    return ()=>{
      alive=false;window.clearTimeout(timer);validation.onload=null;validation.onerror=null;widget.onload=null;widget.onerror=null;
      validation.remove();widget.remove();cardholderGuard?.dispose();
      if(window.wpwlOptions===options){if(previous===undefined)delete window.wpwlOptions;else window.wpwlOptions=previous;}
    };
  },[order,locale,t.hostedSave,compactPayLabel]);
  return <div className="df-host" data-ready={String(ready)} aria-busy={!ready} ref={hostRef}>
    <p role="status">{ready?t.ready:t.loading}</p>
    {validationUnavailable&&<p role="status">{t.validationInactive}</p>}
    <form action={resultUrl} className="paymentWidgets" data-brands={order.brands}/>
  </div>;
}

export default function DatafastSandboxCheckout(props) {
  // Changes in authenticated identity unmount all local payer/card state and widget.
  return <CheckoutSession key={props.userId||'signed-out'} {...props}/>;
}

function CheckoutSession({planKey,billing,source,userId,availability,prefix='/es-ec'}) {
  const locale=prefix.startsWith('/es')?'es':'en',t=words[locale];
  const [order,setOrder]=useState(null),[pending,setPending]=useState(null),[storageError,setStorageError]=useState(false);
  const [quote,setQuote]=useState(null),[payer,setPayer]=useState(defaultPayer),[consent,setConsent]=useState(false);
  const [saveCard,setSaveCard]=useState(false),[savedMethodId,setSavedMethodId]=useState('');
  const [methods,setMethods]=useState([]),[methodsLoaded,setMethodsLoaded]=useState(false);
  const [busy,setBusy]=useState(false),[removing,setRemoving]=useState(false),[error,setError]=useState('');
  const [dependency,setDependency]=useState('');
  const [certification,setCertification]=useState(null),[certError,setCertError]=useState(false);
  const lock=useRef(false),alive=useRef(true);
  const production=availability?.production===true,enabled=availability?.enabled===true,phase2=availability?.phase2===true;
  const tokenization=enabled&&!production&&phase2&&availability?.tokenization===true;
  const v53=enabled&&!production&&phase2&&availability?.certificationV53===true;
  const v53Case=v53?certification?.next:null;
  const caseLabel={decline:locale==='es'?'Rechazo esperado':'Expected decline',approval_a:'Corriente · A',approval_b:'Corriente · B',tokenized:locale==='es'?'Compra tokenizada':'Tokenized payment'};
  const supported=allowedPlan(planKey,billing,source);
  useEffect(()=>{
    let active=true;
    if(v53)apiClient.request('/datafast/certification/v53/next',{cache:'no-store'})
      .then(data=>{if(active&&data&&typeof data==='object')setCertification(data);})
      .catch(()=>{if(active)setCertError(true);});
    return()=>{active=false;};
  },[v53,userId]);
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    try{setPending(readPending(window.sessionStorage,userId));}catch{setStorageError(true);}
  },[userId]);
  useEffect(()=>{
    let active=true;setQuote(null);setConsent(false);
    if(enabled&&production&&supported)apiClient.request(`/datafast/quote?plan=${encodeURIComponent(planKey)}&billing=${encodeURIComponent(billing)}`,{cache:'no-store'})
      .then(q=>{if(active&&validQuote(q))setQuote({...q,planKey,billing});else if(active)setError('quote');})
      .catch(()=>{if(active)setError('quote');});
    return()=>{active=false;};
  },[enabled,production,supported,planKey,billing]);
  useEffect(()=>{
    let active=true;setMethods([]);setMethodsLoaded(!tokenization);
    if(tokenization)apiClient.request('/datafast/registrations',{cache:'no-store'}).then(list=>{
      if(active){if(!Array.isArray(list)){setError('methods');return;}setMethods(list.filter(m=>UUID.test(m?.id||'')));setMethodsLoaded(true);}
    }).catch(()=>{if(active)setError('methods');});
    return()=>{active=false;};
  },[tokenization]);
  useEffect(()=>{
    if(!order)return;
    const expiry=window.setTimeout(()=>setError('expired'),Math.max(0,order.expiresAt-Date.now()));
    return()=>window.clearTimeout(expiry);
  },[order]);

  const quoteReady=!production||(validQuote(quote)&&quote.planKey===planKey&&quote.billing===billing);
  const resultLink=id=>`${prefix}/checkout/success?datafast=${encodeURIComponent(id)}`;
  const validSaved=(!savedMethodId||methods.some(m=>m.id===savedMethodId&&!m.disabled_at&&!m.revoked_at));
  const blocked=!enabled||!supported||storageError||!!pending||!!error||!quoteReady||!methodsLoaded||!validSaved||(v53&&(!v53Case||certError||(v53Case==='tokenized'&&!saveCard)));
  async function start(event){
    event.preventDefault();
    if(lock.current||busy||removing||!consent||blocked||order)return;
    let details;
    try{details=phase2?validatePayer(payer):undefined;}catch{setError('payerError');return;}
    // Mark the attempt before sending. An unknown POST outcome must never
    // trigger a new checkout after a refresh or a second click.
    try{
      const existing=readPending(window.sessionStorage,userId);
      if(existing){setPending(existing);return;}
      markPending(window.sessionStorage,userId);
    }catch{setStorageError(true);return;}
    lock.current=true;setBusy(true);setPending({id:null});setError('');setDependency('');
    const expected={production,phase2,v53Case:v53?v53Case:undefined,v53AmountCents:v53?certification.amountCents:undefined,acceptedAmountCents:production?quote.amountCents:undefined,saveCard:tokenization&&saveCard&&!savedMethodId};
    try{
      const created=await apiClient.request('/datafast/checkout',{method:'POST',body:JSON.stringify({
        planKey,billing,source,v53Case:expected.v53Case,consent:true,acceptedAmountCents:expected.acceptedAmountCents,
        payer:details,saveCard:expected.saveCard,savedMethodId:tokenization&&savedMethodId?savedMethodId:undefined
      })});
      // Preserve a known order ID even if the widget response fails validation.
      if(UUID.test(created?.id||'')){markPending(window.sessionStorage,userId,created.id);if(alive.current)setPending({id:created.id});}
      if(!alive.current)return;
      let checked;
      try{checked=validateWidgetOrder(created,expected);}catch{setError('widget');return;}
      setOrder({...checked,expiresAt:Date.now()+checked.checkoutExpiresInSeconds*1000});
    }catch(e){
      if(!alive.current)return;
      // Only a known pre-claim validation rejection can safely release the local marker.
      const reason=blockedReason(e);setDependency(e2eDependency(e));
      if(safePreclaimRejection(e)){
        try{if(readPending(window.sessionStorage,userId)?.id===null)window.sessionStorage.removeItem(pendingKey(userId));setPending(null);lock.current=false;}catch{setStorageError(true);}
        setError(reason==='payer'?'payerError':'connection');
      }else setError(reason);
    }finally{
      if(alive.current){setBusy(false);if(lock.current)setPayer(defaultPayer());}
    }
  }
  async function removeMethod(id){
    if(lock.current||busy||removing||pending||!methods.some(m=>m.id===id&&!m.disabled_at&&!m.revoked_at)||!window.confirm(t.confirmRemove))return;
    lock.current=true;setRemoving(true);setError('');
    try{
      await apiClient.request(`/datafast/registrations/${encodeURIComponent(id)}`,{method:'DELETE'});
      const next=await apiClient.request('/datafast/registrations',{cache:'no-store'});
      if(alive.current){setMethods(Array.isArray(next)?next.filter(m=>UUID.test(m?.id||'')):[]);setSavedMethodId('');setMethodsLoaded(Array.isArray(next));}
    }catch{if(alive.current){setError('methods');setMethodsLoaded(false);}}
    finally{lock.current=false;if(alive.current)setRemoving(false);}
  }
  const clearPayerError=next=>{if(error==='payerError'){setError('');lock.current=false;}setPayer(next);};
  const fault=error&&error!=='payerError';
  const canShowWidget=!!order&&!fault&&Date.now()<order.expiresAt;
  const canStart=!blocked&&consent&&!busy&&!removing;
  return <section className="df-card" aria-label={t.title}>
    <div className="df-head"><span className="df-head-icon"><CreditCard size={22}/></span><div><h1>{t.title}</h1></div>
      {enabled&&<span className="df-badge">{production?t.live:t.sandbox}</span>}</div>
    {enabled&&<p>{production?t.prod:t.test}</p>}
    {v53&&<div className="df-notice" role="status">
      {certError?(locale==='es'?'Certificación no disponible. Contacta al operador.':'Certification unavailable. Contact the operator.'):
       !certification?(locale==='es'?'Cargando escenario…':'Loading scenario…'):
       v53Case?<><strong>{caseLabel[v53Case]} · USD {formatCents(certification.amountCents)}</strong><p>{locale==='es'?'Solo certificación; no se activa una suscripción.':'Certification only; no subscription is created.'}</p></>:
       <>{locale==='es'?'No hay otra prueba disponible.':'No further test available.'} {certification.last?.id&&<a href={resultLink(certification.last.id)}>{t.status}</a>}</>}
    </div>}
    {storageError&&<div className="df-notice df-warning" role="alert">{t.blocked}: {t.storage}</div>}
    {!enabled&&!pending&&<div className="df-notice df-warning" role="alert">{t.blocked}: {t.unavailable}</div>}
    {enabled&&!supported&&<div className="df-notice df-warning" role="alert">{t.blocked}: {t.unsupported}</div>}
    {error&&<div className="df-notice df-warning" role="alert">{t.blocked}: {dependency||t[error]||t.unknown}</div>}
    {enabled&&supported&&!pending&&!storageError&&!order&&(!v53||!!v53Case&&!certError)&&<form onSubmit={start} noValidate>
      {production&&quoteReady&&<div className="df-summary"><div><span>{t.net}</span><strong>USD {formatCents(quote.netCents)}</strong></div><div><span>{t.tax}</span><strong>USD {formatCents(quote.vatCents)}</strong></div><div className="df-total"><span>{t.total}</span><strong>USD {formatCents(quote.amountCents)}</strong></div></div>}
      {tokenization&&(!v53||v53Case==='tokenized')&&<fieldset className="df-fieldset" disabled={busy||removing||!methodsLoaded}>
        <legend>{t.method}</legend><label className="df-field">{t.method}<select aria-label={t.method} value={savedMethodId} onChange={e=>{setSavedMethodId(e.target.value);setSaveCard(false);}}>
          <option value="">{t.newCard}</option>{!v53&&methods.filter(m=>!m.disabled_at&&!m.revoked_at).map((m,i)=><option key={m.id} value={m.id}>{t.saved} {i+1}</option>)}
        </select></label>
        {!savedMethodId&&<label className="df-check"><input type="checkbox" checked={saveCard} onChange={e=>setSaveCard(e.target.checked)}/>{t.save}</label>}
        <div className="df-method-list">{!v53&&methods.filter(m=>!m.revoked_at).map((m,i)=><div className="df-method-row" key={m.id}><span>{t.saved} {i+1}{m.disabled_at?' · '+t.removePending:''}</span><button type="button" className="df-text-button" disabled={removing||busy||!!m.disabled_at} onClick={()=>removeMethod(m.id)}>{removing?t.removing:t.remove}</button></div>)}</div>
      </fieldset>}
      {phase2&&!production&&<p>{t.testPayer}</p>}
      <PayerFields payer={payer} setPayer={clearPayerError} disabled={busy||removing} t={t} phase2={phase2}/>
      <label className="df-check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/><span>{t.terms} <a href={prefix+'/terms'} target="_blank" rel="noopener noreferrer">{t.termsLink}</a> {t.and} <a href={prefix+'/privacy-policy'} target="_blank" rel="noopener noreferrer">{t.privacy}</a> {production?t.liveAgree:t.certify}</span></label>
      <button type="submit" className="df-button df-full" disabled={!canStart}>{busy?t.preparing:production?t.pay:t.open}</button>
      <p style={{marginTop:12}}><ShieldCheck size={15} aria-hidden="true"/> {t.cardOnly}</p>
    </form>}
    {busy&&<p role="status">{t.preparing}</p>}
    {order&&<><div className="df-summary"><div className="df-total"><span>{production?t.total:t.testAmount}</span><strong>USD {order.amount}</strong></div></div>
      {canShowWidget&&<HostedWidget order={order} resultUrl={window.location.origin+resultLink(order.id)} t={t} locale={locale} onFault={setError}/>}
      <div className="df-actions"><a className="df-button df-secondary df-full" href={resultLink(order.id)}>{t.status}</a></div>
    </>}
    {!order&&pending&&!busy&&<div className="df-notice df-warning"><p>{pending.id?t.pending:t.unknown}</p>{pending.id?<><p className="df-ref">{pending.id}</p><a className="df-button df-secondary" href={resultLink(pending.id)}>{t.status}</a></>:<a className="df-link" href={prefix+'/contact'}>{t.contact}</a>}</div>}
  </section>;
}
