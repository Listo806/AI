import React,{useEffect,useState,useRef} from 'react';
import {Link,useLocation,useSearchParams,useNavigate} from 'react-router-dom';
import apiClient from '../../api/apiClient';
import {useAuth} from '../../context/AuthContext';
import {localePrefixFromPath,withLocalePrefix} from '../../i18n/funnelLocale';
import {safeResultParams,classifyResult,clearMatchingPending,blockedReason,e2eDependency,mayContinueDatafastAccount} from './datafastCheckoutFlow.mjs';
import {datafastSignInUrl,inspectPostPaymentEvidence} from './datafastPostPayment.mjs';
import './datafastCheckout.css';
import {PayerFields,words} from './DatafastSandboxCheckout';
import {defaultPayer,validatePayer} from './datafastCheckoutFlow.mjs';

function V53Recurring({id,es}){
  const t=words[es?'es':'en'];
  const [enabled,setEnabled]=useState(false),[result,setResult]=useState(null),[loaded,setLoaded]=useState(false);
  const [payer,setPayer]=useState(defaultPayer),[consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const lock=useRef(false);
  const url=`/datafast/certification/recurring/${encodeURIComponent(id)}`;
  useEffect(()=>{
    let active=true;
    apiClient.request('/datafast/availability',{cache:'no-store'}).then(async a=>{
      if(!active||a?.certificationV53!==true||a?.sandboxRecurringCertification!==true)return;
      setEnabled(true);
      try{const r=await apiClient.request(url,{cache:'no-store'});if(active)setResult(r);}
      catch(err){if(active&&err?.status!==404)setError(es?'No se pudo consultar. Contacta al operador.':'Status unavailable. Contact the operator.');}
      finally{if(active)setLoaded(true);}
    }).catch(()=>{});
    return()=>{active=false;};
  },[id,es,url]);
  async function run(e,reconcile=false){
    e.preventDefault();if(lock.current||!loaded||!enabled||(!reconcile&&(!consent||result||!!error)))return;
    let details;try{if(!reconcile)details=validatePayer(payer);}catch{setError(t.payerError);return;}
    lock.current=true;setBusy(true);setError('');
    try{const r=await apiClient.request(url+(reconcile?'/reconcile':''),{method:'POST',body:JSON.stringify(reconcile?{}:{payer:details,consent:true,acceptedAmountCents:312})});setResult(r);}
    catch{setError(es?'Resultado incierto. Recarga y consulta el estado; no repitas.':'Uncertain result. Reload and check status; do not retry.');}
    finally{lock.current=false;setBusy(false);}
  }
  if(!enabled)return null;
  return <div className="df-notice"><h2>{es?'Prueba de cobro recurrente':'Recurring certification'}</h2>
    {loaded&&!result&&<form onSubmit={e=>run(e)}><p>USD 3.12 · Sandbox</p><PayerFields payer={payer} setPayer={next=>{if(error===t.payerError)setError('');setPayer(next);}} disabled={busy} t={t} phase2/>
      <label className="df-check"><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>{es?'Autorizo un único cobro recurrente de prueba.':'I authorize one recurring sandbox debit.'}</label>
      <button className="df-button" disabled={busy||!consent||!!error}>{es?'Ejecutar prueba':'Run test'}</button></form>}
    {result&&<><p>{result.status}</p>
      {result.status!=='verified'&&<button className="df-button df-secondary" disabled={busy} onClick={e=>run(e,true)}>{es?'Consultar estado':'Reconcile status'}</button>}
      {result.v53_response_json&&<button className="df-button df-secondary" onClick={()=>{
        const u=URL.createObjectURL(new Blob([JSON.stringify({environment:'sandbox',redacted:true,orderId:id,verificationStatus:result.status,response:result.v53_response_json},null,2)],{type:'application/json'}));
        const a=document.createElement('a');a.href=u;a.download=`datafast-v53-recurring-${id}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(u),1000);
      }}>{es?'Descargar JSON recurrente':'Download recurring JSON'}</button>}</>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}


export default function DatafastPaymentResult(){
  const [params]=useSearchParams(),location=useLocation(),navigate=useNavigate();
  const {user,loading,refreshUser}=useAuth();
  const details=safeResultParams(params);
  const id=details?.id||'',resourcePath=details?.resourcePath??null;
  const prefix=localePrefixFromPath(location.pathname),es=prefix==='/es-ec'||prefix==='/es',pt=prefix==='/pt';
  const t=(en,sp,br)=>es?sp:pt?br:en;
  const path=p=>withLocalePrefix(prefix,p);
  const [attempt,setAttempt]=useState(0),[result,setResult]=useState(null),[continuing,setContinuing]=useState(false);
  const replayLock=useRef(false),exportLock=useRef(false),auditLock=useRef(false),exportKey=useRef('');
  const [exportState,setExportState]=useState(null),[auditState,setAuditState]=useState(null);
  // A stale response may not be rendered for a different owner, callback, or attempt.
  const key=`${user?.id||''}|${id}|${resourcePath||''}|${attempt}`;
  exportKey.current=key;
  useEffect(()=>{exportKey.current=key;return()=>{if(exportKey.current===key)exportKey.current='';};},[key]);
  useEffect(()=>{
    if(loading||!user?.id||!id)return;
    let live=true;replayLock.current=true;
    const controller=new AbortController();
    apiClient.request(`/datafast/checkout/${encodeURIComponent(id)}/verify`,{
      method:'POST',body:JSON.stringify(resourcePath===null?{}:{resourcePath}),signal:controller.signal,cache:'no-store'
    }).then(data=>{
      if(!live)return;
      const classification=classifyResult(data,id);
      if(['activated','sandbox','declined','expired','validation_closed'].includes(classification)){
        try{clearMatchingPending(sessionStorage,user.id,id);}catch{/* payment status stays server-authoritative */}
      }
      setResult({key,data,classification});
    }).catch(error=>{if(live)setResult({key,data:null,classification:'blocked',reason:blockedReason(error),dependency:e2eDependency(error)});})
      .finally(()=>{if(live)replayLock.current=false;});
    return()=>{live=false;controller.abort();replayLock.current=false;};
  },[key,loading,user?.id,id,resourcePath]);
  const current=!loading&&user?.id&&id&&result?.key===key?result:null;
  const status=!details?'invalid':loading?'checking':!user?.id?'signin':current?.classification||'checking';
  const v53Case=current?.data?.v53Case;
  const success=status==='sandbox'||status==='activated';
  const staged=status==='sandbox'&&current?.data?.sandboxActivated===true&&!!current?.data?.testActivation?.subscriptionId;
  const needsNewSession=staged&&current.data.testActivation.alreadyProcessed===false;
  const signInUrl=datafastSignInUrl(prefix,id);
  const title={
    sandbox:staged?t('Test subscription activated','Suscripción de prueba activada','Assinatura de teste ativada'):t('Sandbox payment verified','Pago de prueba verificado','Pagamento de teste verificado'),
    activated:t('Subscription activated','Suscripción activada','Assinatura ativada'),
    checking:t('Checking payment…','Verificando pago…','Verificando pagamento…'),
    pending:t('Payment pending','Pago pendiente','Pagamento pendente'),
    declined:t('Payment not approved','Pago no aprobado','Pagamento não aprovado'),
    validation_closed:t('Validation attempt reconciled','Intento de validación conciliado','Tentativa de validação conciliada'),
    expired:t('Checkout expired','Checkout vencido','Checkout expirado'),
    review:t('Payment requires review','El pago requiere revisión','Pagamento requer revisão'),
    blocked:t('Blocked: verification unavailable','Bloqueado: no se pudo verificar','Bloqueado: verificação indisponível'),
    signin:t('Sign in to verify your payment','Inicia sesión para verificar tu pago','Entre para verificar o pagamento'),
    invalid:t('Invalid payment reference','Referencia de pago inválida','Referência de pagamento inválida')
  }[status];
  const reason=current?.reason==='session'?t('Session expired.','La sesión ha expirado.','A sessão expirou.'):
    current?.reason==='permission'?t('Account permissions or payment ownership must be checked.','Se deben revisar los permisos o el titular del pago.','Verifique as permissões e a titularidade.'):
    t('Datafast or the backend is unavailable. Reconcile before retrying.','Datafast o el backend no está disponible. Concilia antes de reintentar.','Datafast ou backend indisponível. Concilie antes de tentar novamente.');
  const description=staged?t('Sandbox test only. A subscription was activated in the test-only database. The tracking test is not sent to Realize.','Solo prueba Sandbox. Se activó una suscripción en la base de datos de pruebas. El evento de prueba no se envió a Realize.','Somente teste Sandbox. Uma assinatura foi ativada no banco de testes. O evento de teste não foi enviado ao Realize.'):status==='sandbox'?t('Certification only. No live subscription, Analytics First Paid or real tracking conversion is created.','Solo certificación. No se activa una suscripción real ni se genera una conversión real.','Apenas certificação. Não ativa assinatura nem conversão real.'):
    status==='activated'?t('The backend confirmed the payment and subscription.','El servidor confirmó el pago y la suscripción.','O servidor confirmou o pagamento e a assinatura.'):
    status==='validation_closed'?t('This sandbox validation attempt was reconciled and closed. It is not a completed decline test. Start a new decline checkout only once.','Este intento de validación Sandbox se concilió y se cerró. No cuenta como una prueba de rechazo completada. Abre una nueva prueba de rechazo una sola vez.','Esta tentativa Sandbox foi conciliada e encerrada. Não conta como teste de recusa concluído. Inicie um novo teste de recusa uma única vez.'): 
    status==='expired'?t('This checkout is closed. Return to plans only if the previous payment was reconciled.','Este checkout está cerrado. Vuelve a los planes solo si se concilió el pago anterior.','Este checkout está encerrado. Volte aos planos somente se o pagamento anterior foi conciliado.'):
    status==='blocked'?(current?.dependency||reason):t('Do not submit another payment until the status is confirmed.','No realices otro pago hasta confirmar el estado.','Não faça outro pagamento até confirmar o estado.');
  async function continueAccount(){
    if((status!=='activated'&&!staged)||continuing)return;
    setContinuing(true);
    try{
      const fresh=await refreshUser();
      if(!fresh?.id||fresh.id!==user.id){setAttempt(a=>a+1);return;}
      const pending=[fresh.paymentStatus,fresh.accountStatus].some(v=>String(v||'').toLowerCase()==='paid_email_verification_pending');
      navigate(path(mayContinueDatafastAccount(current?.data,fresh,pending)?'/onboarding':'/verify-email'),{replace:true});
    }catch{setAttempt(a=>a+1);}finally{setContinuing(false);}
  }
  async function downloadCertification(collect=false){
    if(exportLock.current||!current?.data?.phase2CertificationExport||needsNewSession)return;
    exportLock.current=true;setExportState({key,busy:true});
    try{
      const endpoint=`/datafast/certification/phase2/${encodeURIComponent(id)}${collect?'/collect':''}`;
      const evidence=await apiClient.request(endpoint,{method:collect?'POST':'GET',cache:'no-store'});
      if(exportKey.current!==key)return;
      if(evidence?.environment!=='sandbox'||evidence.phase!==2||evidence.orderId!==id||evidence.redacted!==true||!evidence.response||typeof evidence.response!=='object'||Array.isArray(evidence.response))throw Error('Invalid evidence');
      // Include metadata so the export is never mistaken for an unredacted response.
      const url=URL.createObjectURL(new Blob([JSON.stringify(evidence,null,2)+'\n'],{type:'application/json'}));
      try{
        const a=document.createElement('a');a.href=url;a.download=`datafast-${v53Case?'v53':'phase2'}-${id}.json`;document.body.append(a);a.click();a.remove();
      }finally{setTimeout(()=>URL.revokeObjectURL(url),1000);}
      setExportState({key,downloaded:true});
    }catch(err){if(exportKey.current===key)setExportState({key,error:true,session:blockedReason(err)==='session',missing:err?.status===404&&status==='sandbox'});}
    finally{exportLock.current=false;}
  }
  async function validatePostPayment(){
    if(auditLock.current||!staged||needsNewSession||current.data.testActivation.alreadyProcessed!==true)return;
    auditLock.current=true;setAuditState({key,busy:true});
    try{
      const evidence=await apiClient.request(`/datafast/certification/e2e/${encodeURIComponent(id)}`,{method:'GET',cache:'no-store'});
      if(exportKey.current!==key)return;
      const report=inspectPostPaymentEvidence(evidence,id,current.data.testActivation.subscriptionId);
      if(!report)throw Error('Invalid E2E evidence');
      setAuditState({key,report});
    }catch(err){if(exportKey.current===key)setAuditState({key,error:true,session:blockedReason(err)==='session'});}
    finally{auditLock.current=false;}
  }
  const auditInfo=auditState?.key===key?auditState:null;
  const exportInfo=exportState?.key===key?exportState:null;
  const auditLabels={
    paid_subscriptions:t('Active test subscription','Suscripción de prueba activa','Assinatura de teste ativa'),
    paid_payments:t('Matching payment','Pago coincidente','Pagamento correspondente'),
    test_events:t('Test tracking event','Evento de seguimiento de prueba','Evento de rastreamento de teste'),
    live_events:t('Live tracking rows for this order','Eventos reales de este pedido','Eventos reais deste pedido'),
    analytics_first_paid:t('Analytics first paid (30 days)','Analytics primer pago (30 días)','Analytics primeiro pagamento (30 dias)'),
    analytics_active_subscriptions:t('Analytics subscriptions (30 days)','Analytics suscripciones (30 días)','Analytics assinaturas (30 dias)')
  };
  const replay=()=>{if(replayLock.current)return;replayLock.current=true;setAttempt(a=>a+1);};
  return <main className="df-shell"><section className="df-card" aria-live="polite">
    <h1>{title}</h1>
    <div className={'df-notice '+(success?'df-success':status==='checking'?'':'df-warning')}><p>{description}</p></div>
    {staged&&current.data.testActivation.emailVerificationMode==='operator_confirmed_sandbox_identity'&&<p>{t('Test identity confirmed by the operator. Real email verification was not performed.','Identidad de prueba confirmada por el operador. No se realizó la verificación real del correo.','Identidade de teste confirmada pelo operador. A verificação real do e-mail não foi realizada.')}</p>}
    {v53Case&&<p>{t('Certification scenario','Escenario de certificación','Cenário de certificação')}: {v53Case}</p>}
    {v53Case==='decline'&&status==='sandbox'&&<div className="df-notice df-warning">{t('Unexpected approval. Do not retry; contact the operator.','Aprobación inesperada. No reintentes; contacta al operador.','Aprovação inesperada. Contate o operador.')}</div>}
    {status==='validation_closed'&&<Link className="df-button" to={path('/checkout?plan=solo&billing=monthly&payment=datafast&internal=1')}>{t('Retry decline test','Repetir prueba de rechazo','Repetir teste de recusa')}</Link>}
    {v53Case==='decline'&&status==='declined'&&<Link className="df-button df-secondary" to={path('/checkout?plan=solo&billing=monthly&payment=datafast')}>{t('Continue to approval test','Continuar a prueba aprobada','Continuar para teste aprovado')}</Link>}
    {id&&user?.id&&current&&<p className="df-ref">{t('Order reference','Referencia del pedido','Referência do pedido')}: {id}</p>}
    {staged&&current.data.testActivation.alreadyProcessed===true&&<p role="status">{t('Existing test activation reused. No second activation was requested by the server.','Se reutilizó la activación de prueba existente. El servidor no creó otra activación.','Ativação de teste existente reutilizada. O servidor não criou outra ativação.')}</p>}
    {status==='sandbox'&&!v53Case&&attempt>0&&<p>{t('Verification was requested again and the order is verified. Server-side count checks remain part of certification.','Se volvió a verificar el pedido. Falta comprobar los conteos del servidor en certificación.','O pedido foi verificado novamente. Falta verificar as contagens no servidor.')}</p>}
    <div className="df-actions">
      {(status==='activated'||(staged&&!needsNewSession))&&<button type="button" className="df-button" disabled={continuing} onClick={continueAccount}>{t('Continue to your account','Continuar a tu cuenta','Continuar para sua conta')}</button>}
      {(status==='signin'||(status==='blocked'&&current?.reason==='session')||needsNewSession||exportInfo?.session||auditInfo?.session)&&<Link className="df-button" to={signInUrl}>{t('Sign in','Iniciar sesión','Entrar')}</Link>}
      {needsNewSession&&<p>{t('Sign in again to refresh subscription permissions before replaying.','Vuelve a iniciar sesión para actualizar los permisos antes de repetir la verificación.','Entre novamente para atualizar permissões antes de repetir a verificação.')}</p>}
      {current&&status!=='activated'&&!needsNewSession&&<button type="button" className="df-button df-secondary" onClick={replay}>{status==='sandbox'?t('Replay verification','Repetir verificación','Repetir verificação'):t('Check again','Verificar de nuevo','Verificar novamente')}</button>}
      {staged&&!needsNewSession&&current.data.testActivation.alreadyProcessed===true&&<button type="button" className="df-button df-secondary" disabled={auditInfo?.busy} onClick={validatePostPayment}>{t('Validate post-payment','Validar pospago','Validar pós-pagamento')}</button>}
      {current?.data?.phase2CertificationExport&&!needsNewSession&&<>
        <button type="button" className="df-button df-secondary" disabled={exportInfo?.busy} onClick={()=>downloadCertification()}>{t('Download certification JSON','Descargar JSON de certificación','Baixar JSON de certificação')}</button>
        {exportInfo?.missing&&<button type="button" className="df-button df-secondary" disabled={exportInfo?.busy} onClick={()=>downloadCertification(true)}>{t('Collect verified gateway response','Recopilar respuesta verificada','Coletar resposta verificada')}</button>}
        {exportInfo?.error&&<p role="status">{t('JSON unavailable. Verify the payment or collect the previously verified response. Do not submit a new payment.','JSON no disponible. Verifica el pago o recopila la respuesta anterior. No realices otro pago.','JSON indisponível. Verifique o pagamento ou colete a resposta anterior. Não faça outro pagamento.')}</p>}
        {exportInfo?.downloaded&&<p role="status">{t('Redacted sandbox evidence requested. Share securely with Datafast.','Evidencia de prueba redactada solicitada. Comparte de forma segura con Datafast.','Evidência de teste com dados removidos solicitada. Compartilhe com segurança com Datafast.')}</p>}
      </>}
      {!success&&status!=='checking'&&<a href={path('/contact')} className="df-link">{t('Contact support','Contactar con soporte','Contatar suporte')}</a>}
      {['sandbox','declined','expired'].includes(status)&&<Link className="df-link" to={path('/pricing')}>{t('Back to plans','Volver a planes','Voltar aos planos')}</Link>}
    </div>
    {v53Case==='tokenized'&&status==='sandbox'&&<V53Recurring key={id} id={id} es={es}/>}
    {auditInfo?.error&&<div className="df-notice df-warning" role="status">{t('Post-payment evidence unavailable. Check your session or ask support; do not pay again.','Evidencia pospago no disponible. Verifica tu sesión o contacta con soporte; no pagues de nuevo.','Evidência pós-pagamento indisponível. Verifique a sessão ou contate suporte; não pague novamente.')}</div>}
    {auditInfo?.report&&<div className={'df-notice '+(auditInfo.report.pass?'df-success':'df-warning')} role="status">
      <h2>{auditInfo.report.pass?t('Post-payment checks passed','Validación pospago correcta','Validação pós-pagamento correta'):t('Post-payment checks require review','Validación pospago requiere revisión','Validação pós-pagamento requer revisão')}</h2>
      <ul>{auditInfo.report.counts.map(r=><li key={r.name}>{auditLabels[r.name]}: {r.actual} / {r.expected}</li>)}</ul>
      <p>{t('Read-only evidence for this order; no new payment or external conversion was requested.','Evidencia de solo lectura de este pedido; no se solicitó otro pago ni conversión externa.','Evidência somente leitura deste pedido; não foi solicitado outro pagamento nem conversão externa.')}</p>
    </div>}
  </section></main>;
}
