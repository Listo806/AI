import React,{useEffect,useState} from 'react';
import {Link,useLocation,useNavigate,useSearchParams} from 'react-router-dom';
import {CreditCard,Landmark} from 'lucide-react';
import apiClient from '../../api/apiClient';
import {useAuth} from '../../context/AuthContext';
import DatafastSandboxCheckout from './DatafastSandboxCheckout';
import {readPending,blockedReason} from './datafastCheckoutFlow.mjs';
import './datafastCheckout.css';

const PLANS={solo:'solo',pro:'solo',team:'business',business:'business',growth:'scale',scale:'scale'};
const planLabel={solo:'Solo',business:'Business',scale:'Scale'};

function LegalLinks(){
  return <nav className="df-legal" aria-label="Información legal">
    <a href="/es-ec/terms" target="_blank" rel="noopener noreferrer">Términos y condiciones</a>
    <a href="/es-ec/privacy-policy" target="_blank" rel="noopener noreferrer">Política de privacidad</a>
    <a href="/es-ec/contact" target="_blank" rel="noopener noreferrer">Contacto</a>
  </nav>;
}
function Shell({children}){return <main className="df-shell">{children}<LegalLinks/></main>;}

/** Only the Ecuador funnel asks about Datafast. For ordinary customers and
 * explicit bank checkout, the existing checkout component is untouched. */
export default function DatafastCheckoutEntry({BankCheckout}){
  const {user,loading}=useAuth();
  const [params]=useSearchParams();
  const choice=params.get('payment');
  useEffect(()=>{try{sessionStorage.setItem('cortexa_market','EC');}catch{/* checkout storage is checked before use */}},[]);
  const source=params.get('source')||'';
  // Never accept a user ID or a role in query parameters.
  if(params.getAll('payment').length>1)return <Shell><section className="df-card"><div className="df-notice df-warning" role="alert">Bloqueado: método de pago ambiguo. Vuelve a los planes.</div></section></Shell>;
  if(loading)return <Shell><section className="df-card"><p role="status">Verificando sesión…</p></section></Shell>;
  if(!user?.id&&choice!=='datafast')return <BankCheckout/>;
  if(source==='trial'&&choice!=='datafast')return <BankCheckout/>;
  return <AuthenticatedEntry key={user?.id||'signed-out'} BankCheckout={BankCheckout} userId={user?.id}/>;
}

function AuthenticatedEntry({BankCheckout,userId}){
  const [params]=useSearchParams(),location=useLocation(),navigate=useNavigate();
  const choice=params.get('payment'),source=params.get('source')||'';
  const explicitDatafast=choice==='datafast'&&params.getAll('payment').length===1;
  let selected=params.get('plan')||'';
  if(!selected){try{selected=localStorage.getItem('trialPlan')||'';}catch{/* not required */}}
  const planKey=PLANS[String(selected).trim().toLowerCase()]||'';
  const billing=params.get('billing')||'monthly';
  const regular=!!planKey&&['monthly','annual'].includes(billing)&&source!=='trial';
  const [state,setState]=useState({kind:'loading',data:null});
  const hasPending=(()=>{try{return !!(userId&&readPending(sessionStorage,userId));}catch{return false;}})();
  const showDatafast=explicitDatafast||hasPending;
  const skipProbe=!userId||(!showDatafast&&(choice==='bank'||!regular));
  useEffect(()=>{
    if(skipProbe)return;
    let alive=true;
    const controller=new AbortController();
    const timeout=setTimeout(()=>{if(alive){setState({kind:'error',reason:'uncertain',data:null});controller.abort();}},8000);
    apiClient.request('/datafast/availability',{cache:'no-store',signal:controller.signal})
      .then(data=>{if(alive&&!controller.signal.aborted)setState({kind:'ready',data});})
      .catch(error=>{if(alive&&!controller.signal.aborted)setState({kind:'error',reason:blockedReason(error),data:null});})
      .finally(()=>clearTimeout(timeout));
    return()=>{alive=false;clearTimeout(timeout);controller.abort();};
  },[userId,skipProbe]);
  const select=method=>{
    const next=new URLSearchParams(params);next.set('payment',method);
    navigate({pathname:location.pathname,search:'?'+next.toString()},{replace:true});
  };
  if(!userId&&showDatafast)return <Shell><section className="df-card"><h1>Pago con Datafast</h1><div className="df-notice df-warning" role="alert">Bloqueado: inicia sesión con la cuenta autorizada.</div><Link className="df-button" to={'/es-ec/sign-in?next='+encodeURIComponent(location.pathname+location.search)}>Iniciar sesión</Link></section></Shell>;
  if(skipProbe)return <BankCheckout/>;
  if(state.kind==='loading')return <Shell><section className="df-card"><p role="status">Verificando métodos de pago…</p></section></Shell>;
  if(showDatafast){
    return <Shell>
      {state.kind==='error'&&<div className="df-notice df-warning" role="alert">Bloqueado: {state.reason==='session'?'la sesión ha expirado.':state.reason==='permission'?'la cuenta no tiene permiso de certificación.':'no se pudo confirmar la conexión con el backend.'}</div>}
      <DatafastSandboxCheckout key={userId} planKey={planKey} billing={billing} source={source} userId={userId} availability={state.data} prefix="/es-ec"/>
      {!hasPending&&state.kind==='ready'&&state.data?.enabled!==true&&<div className="df-actions"><Link to="/es-ec/pricing" className="df-button df-secondary">Volver a planes</Link></div>}
    </Shell>;
  }
  if(state.kind!=='ready'||state.data?.enabled!==true)return <BankCheckout/>;
  // Do not mount BankCheckout yet: it automatically creates a bank order.
  // The chooser is available only when authenticated backend availability permits it.
  return <Shell><section className="df-card"><h1>Selecciona la forma de pago</h1>
    <p>Plan {planLabel[planKey]} · {billing==='annual'?'Facturación anual':'Facturación mensual'}</p>
    <div className="df-choice">
      <button type="button" onClick={()=>select('bank')}><Landmark size={24}/><strong>Transferencia bancaria</strong><small>Genera una referencia y confirma la transferencia.</small></button>
      <button type="button" onClick={()=>select('datafast')}><CreditCard size={24}/><strong>{state.data.production?'Tarjeta · Datafast':'Datafast · Sandbox'}</strong><small>{state.data.production?'Pago con tarjeta en el formulario alojado.':'Certificación con tarjeta de prueba. No activa un plan real.'}</small></button>
    </div>
  </section></Shell>;
}
