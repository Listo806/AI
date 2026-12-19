import React,{useEffect,useState,useRef} from 'react';
import {Link,useLocation,useSearchParams,useNavigate} from 'react-router-dom';
import apiClient from '../../api/apiClient';
import {useAuth} from '../../context/AuthContext';
import {localePrefixFromPath,withLocalePrefix} from '../../i18n/funnelLocale';
import {safeResultParams,classifyResult,clearMatchingPending,blockedReason,e2eDependency} from './datafastCheckoutFlow.mjs';
import './datafastCheckout.css';

export default function DatafastPaymentResult(){
  const [params]=useSearchParams(),location=useLocation(),navigate=useNavigate();
  const {user,loading,refreshUser}=useAuth();
  const details=safeResultParams(params);
  const id=details?.id||'',resourcePath=details?.resourcePath??null;
  const prefix=localePrefixFromPath(location.pathname),es=prefix==='/es-ec'||prefix==='/es',pt=prefix==='/pt';
  const t=(en,sp,br)=>es?sp:pt?br:en;
  const path=p=>withLocalePrefix(prefix,p);
  const [attempt,setAttempt]=useState(0),[result,setResult]=useState(null),[continuing,setContinuing]=useState(false);
  const replayLock=useRef(false);
  // A stale response may not be rendered for a different owner, callback, or attempt.
  const key=`${user?.id||''}|${id}|${resourcePath||''}|${attempt}`;
  useEffect(()=>{
    if(loading||!user?.id||!id)return;
    let live=true;replayLock.current=true;
    const controller=new AbortController();
    apiClient.request(`/datafast/checkout/${encodeURIComponent(id)}/verify`,{
      method:'POST',body:JSON.stringify(resourcePath===null?{}:{resourcePath}),signal:controller.signal,cache:'no-store'
    }).then(data=>{
      if(!live)return;
      const classification=classifyResult(data,id);
      if(['activated','sandbox','declined','expired'].includes(classification)){
        try{clearMatchingPending(sessionStorage,user.id,id);}catch{/* payment status stays server-authoritative */}
      }
      setResult({key,data,classification});
    }).catch(error=>{if(live)setResult({key,data:null,classification:'blocked',reason:blockedReason(error),dependency:e2eDependency(error)});})
      .finally(()=>{if(live)replayLock.current=false;});
    return()=>{live=false;controller.abort();replayLock.current=false;};
  },[key,loading,user?.id,id,resourcePath]);
  const current=!loading&&user?.id&&id&&result?.key===key?result:null;
  const status=!details?'invalid':loading?'checking':!user?.id?'signin':current?.classification||'checking';
  const success=status==='sandbox'||status==='activated';
  const staged=status==='sandbox'&&current?.data?.sandboxActivated===true&&!!current?.data?.testActivation?.subscriptionId;
  const needsNewSession=staged&&current.data.testActivation.alreadyProcessed===false;
  const signInUrl=path('/sign-in')+'?next='+encodeURIComponent(location.pathname+location.search);
  const title={
    sandbox:staged?t('Test subscription activated','Suscripción de prueba activada','Assinatura de teste ativada'):t('Sandbox payment verified','Pago de prueba verificado','Pagamento de teste verificado'),
    activated:t('Subscription activated','Suscripción activada','Assinatura ativada'),
    checking:t('Checking payment…','Verificando pago…','Verificando pagamento…'),
    pending:t('Payment pending','Pago pendiente','Pagamento pendente'),
    declined:t('Payment not approved','Pago no aprobado','Pagamento não aprovado'),
    expired:t('Checkout expired','Checkout vencido','Checkout expirado'),
    review:t('Payment requires review','El pago requiere revisión','Pagamento requer revisão'),
    blocked:t('Blocked: verification unavailable','Bloqueado: no se pudo verificar','Bloqueado: verificação indisponível'),
    signin:t('Sign in to verify your payment','Inicia sesión para verificar tu pago','Entre para verificar o pagamento'),
    invalid:t('Invalid payment reference','Referencia de pago inválida','Referência de pagamento inválida')
  }[status];
  const reason=current?.reason==='session'?t('Session expired.','La sesión ha expirado.','A sessão expirou.'):
    current?.reason==='permission'?t('Account permissions or payment ownership must be checked.','Se deben revisar los permisos o el titular del pago.','Verifique as permissões e a titularidade.'):
    t('Datafast or the backend is unavailable. Reconcile before retrying.','Datafast o el backend no está disponible. Concilia antes de reintentar.','Datafast ou backend indisponível. Concilie antes de tentar novamente.');
  const description=staged?t('Sandbox test only. A subscription was activated in the isolated test database. The tracking test is not sent to Realize.','Solo prueba Sandbox. Se activó una suscripción en la base de datos aislada. El evento de prueba no se envió a Realize.','Somente teste Sandbox. Uma assinatura foi ativada no banco isolado. O evento de teste não foi enviado ao Realize.'):status==='sandbox'?t('Certification only. No live subscription, Analytics First Paid or real tracking conversion is created.','Solo certificación. No se activa una suscripción real ni se genera una conversión real.','Apenas certificação. Não ativa assinatura nem conversão real.'):
    status==='activated'?t('The backend confirmed the payment and subscription.','El servidor confirmó el pago y la suscripción.','O servidor confirmou o pagamento e a assinatura.'):
    status==='blocked'?(current?.dependency||reason):t('Do not submit another payment until the status is confirmed.','No realices otro pago hasta confirmar el estado.','Não faça outro pagamento até confirmar o estado.');
  async function continueAccount(){
    if((status!=='activated'&&!staged)||continuing)return;
    setContinuing(true);
    try{
      const fresh=await refreshUser();
      if(!fresh?.id||fresh.id!==user.id){setAttempt(a=>a+1);return;}
      const pending=[fresh.paymentStatus,fresh.accountStatus].some(v=>String(v||'').toLowerCase()==='paid_email_verification_pending');
      navigate(path(fresh.emailVerifiedAt&&!pending?'/onboarding':'/verify-email'),{replace:true});
    }catch{setAttempt(a=>a+1);}finally{setContinuing(false);}
  }
  const replay=()=>{if(replayLock.current)return;replayLock.current=true;setAttempt(a=>a+1);};
  return <main className="df-shell"><section className="df-card" aria-live="polite">
    <h1>{title}</h1>
    <div className={'df-notice '+(success?'df-success':status==='checking'?'':'df-warning')}><p>{description}</p></div>
    {id&&user?.id&&current&&<p className="df-ref">{t('Order reference','Referencia del pedido','Referência do pedido')}: {id}</p>}
    {status==='sandbox'&&attempt>0&&<p>{t('Verification was requested again and the order is verified. Server-side count checks remain part of certification.','Se volvió a verificar el pedido. Falta comprobar los conteos del servidor en certificación.','O pedido foi verificado novamente. Falta verificar as contagens no servidor.')}</p>}
    <div className="df-actions">
      {(status==='activated'||(staged&&!needsNewSession))&&<button type="button" className="df-button" disabled={continuing} onClick={continueAccount}>{t('Continue to your account','Continuar a tu cuenta','Continuar para sua conta')}</button>}
      {(status==='signin'||(status==='blocked'&&current?.reason==='session')||needsNewSession)&&<Link className="df-button" to={signInUrl}>{t('Sign in','Iniciar sesión','Entrar')}</Link>}
      {needsNewSession&&<p>{t('Sign in again to refresh subscription permissions before replaying.','Vuelve a iniciar sesión para actualizar los permisos antes de repetir la verificación.','Entre novamente para atualizar permissões antes de repetir a verificação.')}</p>}
      {current&&status!=='activated'&&!needsNewSession&&<button type="button" className="df-button df-secondary" onClick={replay}>{status==='sandbox'?t('Replay verification','Repetir verificación','Repetir verificação'):t('Check again','Verificar de nuevo','Verificar novamente')}</button>}
      {!success&&status!=='checking'&&<a href={path('/contact')} className="df-link">{t('Contact support','Contactar con soporte','Contatar suporte')}</a>}
      {['sandbox','declined','expired'].includes(status)&&<Link className="df-link" to={path('/pricing')}>{t('Back to plans','Volver a planes','Voltar aos planos')}</Link>}
    </div>
  </section></main>;
}
