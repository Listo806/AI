import React,{useEffect,useRef,useState} from 'react';
import {Link,useLocation,useSearchParams} from 'react-router-dom';
import {User,Mail,Phone,Layers,CreditCard,Edit2,Lock} from 'lucide-react';
import {useAuth} from '../../context/AuthContext';
import apiClient from '../../api/apiClient';
import {buildLocalizedPath,localeCodeFromPath} from '../../i18n/locales';
import {PayerFields,words} from './DatafastSandboxCheckout';
import GlobalHostedWidget,{GlobalWidgetBoundary} from './DatafastGlobalHostedWidget';
import {UUID,readPending,markPending,validatePayer,pendingKey,safePreclaimRejection} from './datafastCheckoutFlow.mjs';
import {v54Offer,v54Money,validateV54Quote,validateV54Order} from './datafastV54Flow.mjs';
import './datafastGlobalCheckout.css';

const labels={
 en:{details:'Details',edit:'Edit',close:'Done',plan:'Plan',user:'1 user',workspace:'1 workspace',payment:'Secure card payment',terms:'Terms and Conditions',privacy:'Privacy Policy',agree:'I agree to the',and:'and',contact:'Contact',pay:'Pay',prepare:'Continue to secure payment',billing:'Billing information required by Datafast',missing:'Complete your billing details to continue.',startup:'Checking secure payment availability…',unavailable:'Card payments are not available for this account yet.',signIn:'Sign in to continue',signInNote:'Sign in to view your account details and open the secure card form.',unsupported:'This checkout link is not valid. Return to your plans.',plans:'View plans',test:'Sandbox · Test only',testInfo:'Product price shown for review. Only the test amount below will be submitted. Use authorized Datafast test cards; no real subscription will be activated.',testAmount:'Sandbox transaction amount',pending:'A payment attempt is unresolved. Verify its status before starting another.',check:'Verify payment status',problem:'Payment preparation could not be confirmed. Do not try another payment until support verifies the status.',storage:'Session storage unavailable. No payment will be started.',expiry:'The payment form expired. Verify its status before trying again.',phone:'Phone',preclaim:'The checkout was not created. Review account or payment settings, then reload.',renew:'This payment covers the selected period. Automatic renewal is not enabled by this checkout.',noDetails:'Not provided',monthly:'Monthly subscription',annual:'Annual subscription',tax:'Tax included in quoted total',ready:'Enter your card details in the secure Datafast form.',loading:'Opening secure Datafast form…'},
 es:{details:'Datos',edit:'Editar',close:'Listo',plan:'Plan',user:'1 usuario',workspace:'1 espacio de trabajo',payment:'Pago seguro con tarjeta',terms:'Términos y condiciones',privacy:'Política de privacidad',agree:'Acepto los',and:'y la',contact:'Contacto',pay:'Pagar',prepare:'Continuar al pago seguro',billing:'Datos de facturación requeridos por Datafast',missing:'Completa los datos de facturación para continuar.',startup:'Comprobando disponibilidad de pago…',unavailable:'El pago con tarjeta aún no está disponible para esta cuenta.',signIn:'Iniciar sesión',signInNote:'Inicia sesión para ver tus datos y abrir el formulario seguro.',unsupported:'Este enlace de pago no es válido. Vuelve a los planes.',plans:'Ver planes',test:'Sandbox · Pruebas',testInfo:'Precio comercial mostrado para revisión. Solo se enviará el importe de prueba indicado abajo. Usa tarjetas de prueba autorizadas; no se activará una suscripción real.',testAmount:'Importe de prueba',pending:'Hay un intento de pago pendiente. Verifica su estado antes de iniciar otro.',check:'Verificar estado del pago',problem:'No se confirmó la preparación del pago. No vuelvas a pagar hasta que soporte verifique el estado.',storage:'Almacenamiento de sesión no disponible. No se iniciará el pago.',expiry:'El formulario venció. Verifica el estado antes de volver a intentar.',phone:'Teléfono',preclaim:'No se creó el checkout. Revisa la cuenta o configuración y recarga la página.',renew:'Este pago cubre el período seleccionado. Este checkout no habilita la renovación automática.',noDetails:'Sin datos',monthly:'Suscripción mensual',annual:'Suscripción anual',tax:'Impuestos incluidos en el total cotizado',ready:'Introduce la tarjeta en el formulario seguro de Datafast.',loading:'Abriendo formulario seguro de Datafast…'},
 pt:{details:'Dados',edit:'Editar',close:'Concluir',plan:'Plano',user:'1 usuário',workspace:'1 espaço de trabalho',payment:'Pagamento seguro com cartão',terms:'Termos e condições',privacy:'Política de privacidade',agree:'Concordo com os',and:'e a',contact:'Contato',pay:'Pagar',prepare:'Continuar para pagamento seguro',billing:'Dados de cobrança exigidos pela Datafast',missing:'Complete os dados de cobrança para continuar.',startup:'Verificando disponibilidade de pagamento…',unavailable:'O pagamento com cartão ainda não está disponível para esta conta.',signIn:'Entrar',signInNote:'Entre para visualizar os dados da conta e abrir o formulário seguro.',unsupported:'Este link de pagamento não é válido. Volte aos planos.',plans:'Ver planos',test:'Sandbox · Testes',testInfo:'Preço comercial exibido para revisão. Somente o valor de teste abaixo será enviado. Use cartões de teste autorizados; nenhuma assinatura real será ativada.',testAmount:'Valor de teste',pending:'Existe uma tentativa de pagamento pendente. Verifique o estado antes de iniciar outra.',check:'Verificar pagamento',problem:'Não foi possível confirmar a preparação do pagamento. Não pague novamente até a confirmação do suporte.',storage:'Armazenamento de sessão indisponível. Nenhum pagamento será iniciado.',expiry:'O formulário expirou. Verifique o estado antes de tentar novamente.',phone:'Telefone',preclaim:'O checkout não foi criado. Revise a conta ou configuração e recarregue.',renew:'Este pagamento cobre o período selecionado. Este checkout não habilita renovação automática.',noDetails:'Não informado',monthly:'Assinatura mensal',annual:'Assinatura anual',tax:'Impostos incluídos no total cotado',ready:'Insira o cartão no formulário seguro da Datafast.',loading:'Abrindo formulário seguro da Datafast…'}
};
const recovery={
 en:{reopen:'Open existing test card form (review only)',reviewOnly:'Screenshot review only. Card entry and payment are disabled.',resumeFailed:'The existing test form cannot be reopened. It may have expired or require reconciliation. Check its status; do not start another payment.',widgetFailure:'The secure card form could not load. Verify payment status before trying again.',code:'Diagnostic'},
 es:{reopen:'Abrir formulario de prueba existente (solo revisión)',reviewOnly:'Solo revisión de captura. El ingreso de tarjeta y el pago están deshabilitados.',resumeFailed:'No se puede reabrir el formulario existente. Puede haber vencido o requerir conciliación. Verifica el estado; no inicies otro pago.',widgetFailure:'No se pudo cargar el formulario seguro. Verifica el estado antes de volver a intentar.',code:'Diagnóstico'},
 pt:{reopen:'Abrir formulário de teste existente (somente revisão)',reviewOnly:'Somente revisão da captura. A entrada do cartão e o pagamento estão desabilitados.',resumeFailed:'Não é possível reabrir o formulário existente. Pode ter expirado ou exigir conciliação. Verifique o estado; não inicie outro pagamento.',widgetFailure:'Não foi possível carregar o formulário seguro. Verifique o estado antes de tentar novamente.',code:'Diagnóstico'}
};
const ptPayer={...words.en,payer:labels.pt.billing,first:'Nome',middle:'Segundo nome',surname:'Sobrenome',type:'Tipo de documento',doc:'Número do documento',phone:'Telefone',street:'Endereço de cobrança',country:'País de cobrança (ISO)',service:'Endereço do serviço',delivery:'País do serviço (ISO)',ready:labels.pt.ready,loading:labels.pt.loading,validationInactive:'O script adicional está indisponível; o teste Sandbox continua.'};
const initialPayer=user=>({givenName:user?.firstName||user?.first_name||'',middleName:'',surname:user?.lastName||user?.last_name||'',phone:user?.phone||'',documentType:'IDCARD',documentId:'',billingStreet:'',billingCountry:'',shippingStreet:'',shippingCountry:''});
const Title=({icon:Icon,children,action})=><div className="df54-heading"><span className="df54-icon"><Icon size={23}/></span><h2>{children}</h2>{action}</div>;
const Line=({icon:Icon,children})=><div className="df54-line"><Icon size={18}/><span>{children}</span></div>;
export function BrandMarks({brands}){
 return <div className="df54-brands" aria-label="Card brands">{brands?.split(' ').includes('VISA')&&<span className="df54-visa">VISA</span>}{brands?.split(' ').includes('MASTER')&&<span title="Mastercard" className="df54-master"><i/><i/></span>}</div>;
}
export default function DatafastGlobalCheckout(){
  const {pathname,search}=useLocation(),[params]=useSearchParams(),{user,loading}=useAuth();
  const lang=localeCodeFromPath(pathname),offer=v54Offer(params);
  return <GlobalSession key={user?.id||'guest'} {...{user,loading,lang,offer,returnPath:pathname+search}}/>;
}
export function GlobalSession({user,loading,lang,offer,returnPath}){
 const t={...(labels[lang]||labels.en),...(recovery[lang]||recovery.en)},wt=lang==='pt'?ptPayer:words[lang]||words.en;
 const path=x=>buildLocalizedPath(x,lang);
 const loginParams=new URLSearchParams();
 if(offer?.billing==='annual')loginParams.set('billing','annual');
 const requestedReview=new URL(returnPath,window.location.origin).searchParams.get('review');
 if(UUID.test(requestedReview||''))loginParams.set('review',requestedReview);
 const loginTarget=path('/checkout')+(loginParams.size?'?'+loginParams.toString():'');
 const signin=path('/sign-in')+'?next='+encodeURIComponent(loginTarget);
 const accessNote={
  en:'For certification review, please sign in with an authorized Sandbox test account or contact support.',
  es:'Para la revisión de certificación, inicia sesión con una cuenta de prueba Sandbox autorizada o contacta con soporte.',
  pt:'Para a revisão de certificação, entre com uma conta de teste Sandbox autorizada ou entre em contato com o suporte.'
 }[lang]||'Please contact support.';
 const [payer,setPayer]=useState(()=>initialPayer(user)),[editing,setEditing]=useState(false),[consent,setConsent]=useState(false);
 const [quote,setQuote]=useState(null),[quoteDone,setQuoteDone]=useState(false),[pending,setPending]=useState(null),[storageReady,setStorageReady]=useState(false);
 const [order,setOrder]=useState(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
 const lock=useRef(false),alive=useRef(true);
 const [diagnostic,setDiagnostic]=useState(''),[reviewOnly,setReviewOnly]=useState(false);
 const widgetFault=reason=>{setOrder(null);setDiagnostic(reason);setError('widgetFailure');lock.current=false;};
 useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
 useEffect(()=>{
   if(!user?.id)return;
   try{
     const existing=readPending(window.sessionStorage,user.id);
     // Explicit order reference is only a request to REVIEW, never authorization
     // to create a new checkout. Existing session marker always takes precedence.
     const requested=new URL(returnPath,window.location.origin).searchParams.get('review');
     setPending(existing||(UUID.test(requested||'')?{id:requested}:null));setStorageReady(true);
   }catch{setError('storage');}
 },[user?.id,returnPath]);
 useEffect(()=>{
   let active=true;
   if(!loading&&user?.id&&offer){
    apiClient.request('/datafast/v54/quote?plan=solo&billing='+offer.billing,{cache:'no-store'})
      .then(q=>{if(active)setQuote(validateV54Quote(q,offer));})
      .catch(()=>{}).finally(()=>{if(active)setQuoteDone(true);});
   }
   return()=>{active=false};
 },[user?.id,loading,offer?.billing]);
 useEffect(()=>{if(!order)return;const timer=setTimeout(()=>setError('expiry'),Math.max(0,order.expiresAt-Date.now()));return()=>clearTimeout(timer);},[order]);
 const result=id=>path('/checkout/success')+'?datafast='+encodeURIComponent(id);
 const frozen=busy||!!pending||!!order, amount=quote?.amountCents;
 const payLabel=t.pay+' '+v54Money(amount||offer?.displayAmountCents||15700);
 const openEdit=()=>{if(!frozen)setEditing(e=>!e);};
 async function prepare(){
  if(lock.current||frozen||!storageReady||!quote||!consent||!user?.id||!offer)return;
  let details;
  try{details=validatePayer(payer);}catch{setEditing(true);setError('missing');return;}
  try{
    const existing=readPending(window.sessionStorage,user.id);
    if(existing){setPending(existing);return;}
    markPending(window.sessionStorage,user.id);
  }catch{setError('storage');return;}
  lock.current=true;setBusy(true);setError('');setEditing(false);setPending({id:null});
  try{
   const created=await apiClient.request('/datafast/v54/checkout',{method:'POST',body:JSON.stringify({planKey:'solo',billing:offer.billing,source:'direct-paid',mode:quote.mode,acceptedAmountCents:quote.amountCents,consent:true,payer:details})});
   if(UUID.test(created?.id||'')){markPending(window.sessionStorage,user.id,created.id);if(alive.current)setPending({id:created.id});}
   if(!alive.current)return;
   let checked;
   try{checked=validateV54Order(created,quote);}catch{setDiagnostic('checkoutContract');setError('widgetFailure');lock.current=false;return;}
   setOrder({...checked,expiresAt:Date.now()+checked.checkoutExpiresInSeconds*1000});
  }catch(e){
   if(!alive.current)return;
   // Only explicit pre-claim payer validation failure is safe to retry.
   const msg=e?.serverMessage||e?.message||'';
   const payerRejected=e?.status===400&&/^(Invalid payer (givenName|middleName|surname|phone|billingStreet|billingCountry|shippingStreet|shippingCountry|documentId)|Invalid RUC|Invalid customer IP or email)$/.test(msg);
   const preclaim=payerRejected||safePreclaimRejection(e)||
    (e?.status===400&&['v54 dedicated scan account required','Invalid v54 checkout consent or quote','Unsupported v54 offer'].includes(msg))||
    (e?.status===503&&['v54 card checkout unavailable','v54 scan unavailable','v54 production unavailable','v54 price or tax requires review','v54 price or seat limit requires review'].includes(msg))||
    (e?.status===409&&msg==='Price changed; confirm the server quote');
   if(preclaim){
    try{
      if(readPending(window.sessionStorage,user.id)?.id===null)window.sessionStorage.removeItem(pendingKey(user.id));
      setPending(null);lock.current=false;setError(payerRejected?'missing':'preclaim');if(payerRejected)setEditing(true);
    }catch{setError('storage');}
   }else setError('problem');
  }finally{if(alive.current)setBusy(false);}
 }
 async function reopen(){
  if(lock.current||busy||!pending?.id||!quote||quote.mode!=='sandbox'||order)return;
  lock.current=true;setBusy(true);setError('');setDiagnostic('');
  try{
   const existing=await apiClient.request('/datafast/v54/checkout/'+encodeURIComponent(pending.id)+'/review?billing='+offer.billing,{cache:'no-store'});
   if(existing?.id!==pending.id||existing?.reviewOnly!==true)throw new Error('Review contract mismatch');
   const checked=validateV54Order(existing,quote);
   const current=readPending(window.sessionStorage,user.id);
   if(current&&current.id!==checked.id)throw new Error('Existing unresolved checkout');
   markPending(window.sessionStorage,user.id,checked.id);
   if(alive.current){setReviewOnly(true);setOrder({...checked,expiresAt:Date.now()+checked.checkoutExpiresInSeconds*1000});}
  }catch{if(alive.current)setError('resumeFailed');}
  finally{lock.current=false;if(alive.current)setBusy(false);}
 }
 const name=[payer.givenName,payer.middleName,payer.surname].filter(Boolean).join(' ')||user?.name||user?.fullName||user?.full_name||t.noDetails;
 return <main className="df54-page"><div className="df54-layout">
 <div className="df54-left">
  <section className="df54-card">
   <Title icon={User} action={user?.id&&!frozen&&<button className="df54-edit" type="button" onClick={openEdit} aria-expanded={editing}>{editing?t.close:t.edit}<Edit2 size={17}/></button>}>{t.details}</Title>
   <div className="df54-lines">
    <Line icon={User}>{name}</Line><Line icon={Mail}>{user?.email||t.noDetails}</Line><Line icon={Phone}>{payer.phone||t.noDetails}</Line>
   </div>
   {editing&&<div className="df54-payer"><PayerFields phase2 payer={payer} setPayer={next=>{setPayer(next);if(error==='missing')setError('');}} disabled={frozen} t={{...wt,payer:t.billing}}/></div>}
  </section>
  <section className="df54-card"><Title icon={Layers}>{t.plan}</Title>
   <div className="df54-plan"><div><div>{t.user}</div><div>{t.workspace}</div></div><div className="df54-price"><strong>{offer?v54Money(offer.displayAmountCents):'—'}</strong>{offer&&<small>{offer.billing==='annual'?t.annual:t.monthly}</small>}</div></div>
  </section>
 </div>
 <section className="df54-card df54-payment">
  <Title icon={CreditCard} action={<BrandMarks brands={quote?.brands}/>} >{t.payment}</Title>
  {!offer?<><p role="alert">{t.unsupported}</p><Link to={path('/pricing')}>{t.plans}</Link></>:loading?<p role="status">{t.startup}</p>:!user?.id?<><p>{t.signInNote}</p><Link className="df54-primary" to={signin}>{t.signIn}</Link></>:!quoteDone?<p role="status">{t.startup}</p>:!quote&&!pending?<><p role="alert">{t.unavailable}</p><p>{accessNote}</p><Link to={path('/contact')}>{t.contact}</Link></>:<>
    {quote?.mode==='sandbox'&&<div className="df54-test" role="status"><strong>{t.test}</strong><p>{t.testInfo}</p><div>{t.testAmount} <b>{v54Money(amount)}</b></div></div>}
    {quote?.mode==='production'&&<p className="df54-required">{t.renew}</p>}
    {quote?.mode==='production'&&quote.vatCents>0&&<small>{t.tax}: {v54Money(quote.vatCents)}</small>}
    {error&&<div className="df54-warning" role="alert">{t[error]||t.problem}{diagnostic&&<small> {t.code}: {diagnostic}</small>}</div>}
    {!pending&&quote&&<p className="df54-required">{t.billing}</p>}
    {quote&&(!pending||order)&&<label className="df54-consent"><input type="checkbox" checked={consent} disabled={frozen} onChange={e=>setConsent(e.target.checked)}/><span>{t.agree} <a href={path('/terms')} target="_blank" rel="noopener noreferrer">{t.terms}</a> {t.and} <a href={path('/privacy-policy')} target="_blank" rel="noopener noreferrer">{t.privacy}</a>.</span></label>}
    {!pending&&quote&&<button type="button" className="df54-primary" onClick={prepare} disabled={!consent||!storageReady||busy||error==='storage'||error==='preclaim'}><Lock size={19}/>{busy?t.loading:t.prepare}</button>}
    {order&&!error&&<GlobalWidgetBoundary onFault={widgetFault}><GlobalHostedWidget order={order} resultUrl={window.location.origin+result(order.id)} t={{...wt,ready:t.ready,loading:t.loading,reviewOnly:t.reviewOnly}} locale={lang==='pt'?'pt':lang} compactPayLabel={payLabel} reviewOnly={reviewOnly} onFault={widgetFault}/></GlobalWidgetBoundary>}
    {pending&&!order&&<p>{t.pending}</p>}
    {pending?.id&&!order&&quote?.mode==='sandbox'&&<button type="button" className="df54-secondary df54-reopen" onClick={reopen} disabled={busy||error==='resumeFailed'}>{busy?t.loading:t.reopen}</button>}
    {pending?.id?<a className="df54-secondary" href={result(pending.id)}>{t.check}</a>:pending&&<a href={path('/contact')}>{t.contact}</a>}
  </>}
 </section>
 </div><nav className="df54-legal" aria-label={t.terms}>{[['/terms',t.terms],['/privacy-policy',t.privacy],['/contact',t.contact]].map(([p,label])=><a key={p} href={path(p)} target="_blank" rel="noopener noreferrer">{label}</a>)}</nav></main>;
}
