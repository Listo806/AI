import React, { useEffect, useRef, useState } from 'react';
import { UserRoundPlus, MessageCircle, CalendarDays, SquareCheckBig, ChartNoAxesColumnIncreasing, Sparkles, UsersRound, CreditCard, Mail, Bell, Clock3, Coins, House, LayoutGrid, Shield, LockKeyhole, X } from 'lucide-react';
import apiClient from '../../api/apiClient';
import './account.css';
import './settings.css';

const rows = [
  ['newLeadAssigned','New lead assigned','',UserRoundPlus],
  ['newCustomerMessage','New customer message','',MessageCircle],
  ['appointmentUpdates','Appointments','Bookings, changes, and reminders',CalendarDays],
  ['taskUpdates','Tasks','',SquareCheckBig],
  ['pipelineChanges','Pipeline activity','',ChartNoAxesColumnIncreasing],
  ['aiHumanAssistance','AI agent handoff','When the AI Agent needs a person to step in',Sparkles],
  ['importantTeamActivity','Team activity','',UsersRound],
  ['billingAccountAlerts','Billing and account alerts','',CreditCard],
];
const dn = {...Object.fromEntries(rows.map(([key])=>[key,true])),emailNotifications:true,inAppNotifications:true};
const dp = {timeZone:'America/Bogota',dateFormat:'MM/DD/YYYY',timeFormat:'12h',currency:'USD',defaultLandingPage:'/dashboard',defaultWorkspace:''};
const zones = ['America/Bogota','America/New_York','America/Chicago','America/Denver','America/Los_Angeles','America/Sao_Paulo','Europe/London','Asia/Ho_Chi_Minh','UTC'];
const currencies = {USD:'US Dollar',EUR:'Euro',GBP:'British Pound',CAD:'Canadian Dollar',AUD:'Australian Dollar',BRL:'Brazilian Real',MXN:'Mexican Peso'};
const errorText = e => e?.message || 'Something went wrong. Please try again.';
const post = (path,body={}) => apiClient.request(path,{method:'POST',body:JSON.stringify(body)});

function Toggle({checked,onChange,disabled,label}) {
  return <button type="button" className={`stx-toggle ${checked?'on':''}`} aria-label={label} role="switch" aria-checked={!!checked} disabled={disabled} onClick={()=>onChange(!checked)}><span/></button>;
}
function Icon({C}) { return <span className="stx-icon" aria-hidden="true"><C size={22}/></span>; }
function Row({C,title,description,children}) {
  return <div className="stx-row"><Icon C={C}/><div className="stx-copy"><b>{title}</b>{description&&<span>{description}</span>}</div>{children}</div>;
}
function SettingsDialog({modal,close,busy,onBack,children}) {
  const ref=useRef(null);
  useEffect(()=>{
    const previous=document.activeElement;
    ref.current?.querySelector('input, .stx-primary, .stx-x')?.focus();
    const key=e=>{
      if(e.key==='Escape'&&!busy){e.preventDefault();close();}
      if(e.key==='Tab'){
        const items=[...ref.current.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]')];
        if(!items.length)return;
        if(e.shiftKey&&document.activeElement===items[0]){e.preventDefault();items.at(-1).focus();}
        else if(!e.shiftKey&&document.activeElement===items.at(-1)){e.preventDefault();items[0].focus();}
      }
    };
    document.addEventListener('keydown',key);
    return()=>{document.removeEventListener('keydown',key);previous?.isConnected&&previous.focus();};
  },[modal,busy]); // close only clears state; no stale values.
  return <div className="stx-modal-bg" onMouseDown={e=>{if(e.target===e.currentTarget&&!busy)close();}}>
    <div className="stx-modal" ref={ref} role="dialog" aria-modal="true" aria-labelledby="stx-dialog-heading">
      <button type="button" className="stx-x" aria-label="Close" disabled={busy} onClick={close}><X size={22}/></button>
      {children}
      {onBack&&<button type="button" className="stx-outline" disabled={busy} onClick={onBack}>Back</button>}
    </div>
  </div>;
}
export default function Settings() {
  const [tab,setTab]=useState('notifications'),[n,setN]=useState(dn),[p,setP]=useState(dp),[ws,setWs]=useState([]);
  const [loading,setLoading]=useState(true),[loadError,setLoadError]=useState(''),[saving,setSaving]=useState(false),[msg,setMsg]=useState(null);
  const [sec,setSec]=useState(null),[securityLoading,setSecurityLoading]=useState(false),[modal,setModal]=useState(null),[setup,setSetup]=useState(null),[code,setCode]=useState(''),[recovery,setRecovery]=useState([]),[busy,setBusy]=useState(false),[dialogError,setDialogError]=useState('');
  useEffect(()=>{
    let active=true;
    apiClient.request('/settings/me').then(d=>{
      if(!active)return;
      setN({...dn,...d.notifications});
      setP({...dp,...d.preferences,defaultWorkspace:d.preferences?.defaultWorkspace||''});
      setWs(d.availableWorkspaces||[]);
    }).catch(e=>active&&setLoadError(errorText(e))).finally(()=>active&&setLoading(false));
    return()=>{active=false;};
  },[]);
  const loadSecurity=async()=>{const s=await apiClient.request('/security/status');setSec(s||{});};
  useEffect(()=>{
    if(tab!=='security')return;
    let active=true;
    setSecurityLoading(true);setSec(null);
    apiClient.request('/security/status').then(s=>active&&setSec(s||{})).catch(e=>active&&setMsg({text:errorText(e),error:true})).finally(()=>active&&setSecurityLoading(false));
    return()=>{active=false;};
  },[tab]);
  const save=async()=>{
    setSaving(true);setMsg(null);
    try{
      const r=await apiClient.request(tab==='notifications'?'/settings/me/notifications':'/settings/me/preferences',{
        method:'PATCH',body:JSON.stringify(tab==='notifications'?n:{...p,defaultWorkspace:p.defaultWorkspace||null})
      });
      if(r.notifications)setN({...dn,...r.notifications});
      if(r.preferences)setP({...dp,...r.preferences,defaultWorkspace:r.preferences.defaultWorkspace||''});
      setMsg({text:'Settings saved successfully.'});
    }catch(e){setMsg({text:errorText(e),error:true});}finally{setSaving(false);}
  };
  const close=()=>{setModal(null);setCode('');setSetup(null);setRecovery([]);setDialogError('');};
  const open=next=>{setCode('');setDialogError('');setModal(next);};
  const run=async action=>{
    if(busy)return;
    setBusy(true);setDialogError('');
    try{await action();}catch(e){setDialogError(errorText(e));}finally{setBusy(false);}
  };
  const refreshSecurity=async()=>{
    try{await loadSecurity();}catch(e){setSec(null);setMsg({text:errorText(e),error:true});}
  };
  const begin2fa=()=>{
    open('2fa');
    run(async()=>{setSetup(await post('/security/2fa/setup'));});
  };
  const finishRecovery=async(path)=>{
    const d=await post(path,{code:code.trim()});
    setRecovery(d.recoveryCodes||[]);setSetup(null);open('recovery');await refreshSecurity();
  };
  const pref=(key,value)=>setP(s=>({...s,[key]:value}));
  const changeNotification=(key,value)=>setN(s=>({...s,[key]:value}));
  const select=(key,label,options)=><select aria-label={label} value={p[key]} onChange={e=>pref(key,e.target.value)}>{options.map(x=>Array.isArray(x)?<option key={x[0]} value={x[0]}>{x[1]}</option>:<option key={x}>{x}</option>)}</select>;
  const passwordDate=sec?.passwordChangedAt?new Date(sec.passwordChangedAt):null;
  const lastChanged=passwordDate&&Number.isFinite(+passwordDate)?'Last changed '+passwordDate.toLocaleDateString('en-US',{month:'short',day:'numeric',year:'numeric'}):'Password is protected';
  if(loading||loadError)return <div className="st-page stx-page"><header><h1>Settings</h1></header><p role={loadError?'alert':'status'}>{loadError||'Loading settings…'}</p></div>;

  return <div className={`st-page stx-page stx-${tab}`}>
    <header><h1>Settings</h1></header>
    <nav className="stx-tabs" aria-label="Settings">
      {['notifications','preferences','security'].map(x=><button type="button" key={x} className={tab===x?'active':''} aria-current={tab===x?'page':undefined} disabled={saving} onClick={()=>{setTab(x);setMsg(null);}}>{x[0].toUpperCase()+x.slice(1)}</button>)}
    </nav>
    {msg&&<div className={`stx-msg ${msg.error?'stx-error':''}`} role={msg.error?'alert':'status'}>{msg.text}</div>}
    {tab==='notifications'&&<>
      <section className="stx-box stx-delivery" aria-label="Delivery">
        <h2>Delivery</h2>
        {[['emailNotifications','Email',Mail],['inAppNotifications','In-app',Bell]].map(([key,label,C])=><div className="stx-delivery-option" key={key}><Icon C={C}/><b>{label}</b><Toggle label={label+' notifications'} checked={n[key]} onChange={v=>changeNotification(key,v)}/></div>)}
      </section>
      <section className="stx-box stx-notification-types">
        <h2>Notification types</h2>
        {rows.map(([key,title,desc,C])=><Row key={key} C={C} title={title} description={desc}><Toggle label={title} checked={n[key]} disabled={key==='billingAccountAlerts'} onChange={v=>changeNotification(key,v)}/></Row>)}
      </section>
    </>}
    {tab==='preferences'&&<>
      <section className="stx-box stx-preference-group">
        <h2>Region and formats</h2>
        <Row C={Clock3} title="Time zone" description="Used for appointments and reminders">{select('timeZone','Time zone',zones.includes(p.timeZone)?zones:[p.timeZone,...zones])}</Row>
        <Row C={CalendarDays} title="Date format">{select('dateFormat','Date format',['MM/DD/YYYY','DD/MM/YYYY','YYYY-MM-DD'])}</Row>
        <Row C={Clock3} title="Time format"><div className="stx-segment">{['12h','24h'].map(v=><button type="button" key={v} className={p.timeFormat===v?'active':''} aria-pressed={p.timeFormat===v} onClick={()=>pref('timeFormat',v)}>{v==='12h'?'12-hour':'24-hour'}</button>)}</div></Row>
        <Row C={Coins} title="Default currency">{select('currency','Default currency',Object.entries(currencies).map(([k,v])=>[k,k+' — '+v]))}</Row>
      </section>
      <section className="stx-box stx-preference-group">
        <h2>On sign-in</h2>
        <Row C={House} title="Default landing page">{select('defaultLandingPage','Default landing page',[['/dashboard','Dashboard'],['/dashboard/leads','Leads'],['/dashboard/pipeline','Pipeline'],['/dashboard/contacts','Contacts'],['/dashboard/calendar','Calendar'],['/dashboard/whatsapp','Conversations']])}</Row>
        <Row C={LayoutGrid} title="Default workspace">{select('defaultWorkspace','Default workspace',[['','No default workspace'],...ws.map(w=>[w.id,w.label])])}</Row>
      </section>
    </>}
    {tab!=='security'&&<div className="stx-save"><button type="button" className="stx-primary" onClick={save} disabled={saving}>{saving?'Saving…':'Save changes'}</button></div>}
    {tab==='security'&&<section className="stx-box stx-account-security" aria-busy={securityLoading}>
      <div className="stx-row stx-password-row"><div className="stx-security-label"><Icon C={LockKeyhole}/><b>Password</b></div><span className="stx-password-date">{securityLoading?'Loading…':sec?lastChanged:'Status unavailable'}</span><button type="button" className="stx-outline" onClick={()=>open('password')}>Change password</button></div>
      <div className="stx-row stx-2fa-row"><div className="stx-security-label"><Icon C={Shield}/><b>Two-step verification</b><span className={`stx-badge ${sec?.twoFactorEnabled?'on':''}`}>{!sec?'—':sec.twoFactorEnabled?'On':'Off'}</span></div><button type="button" className="stx-primary" disabled={!sec||securityLoading||busy} onClick={()=>sec.twoFactorEnabled?open('manage2fa'):begin2fa()}>{sec?.twoFactorEnabled?'Manage':'Set up'}</button></div>
    </section>}
    {modal&&<SettingsDialog modal={modal} close={close} busy={busy} onBack={['disable2fa','generateRecovery'].includes(modal)?()=>open('manage2fa'):null}>
      {dialogError&&<div className="stx-error" role="alert">{dialogError}</div>}
      {modal==='2fa'&&<>
        <h3 id="stx-dialog-heading">Set up two-step verification</h3>
        {!setup?<><p>{busy?'Preparing setup…':'Setup could not be loaded.'}</p>{!busy&&<button className="stx-primary" onClick={begin2fa}>Try again</button>}</>:<>
          <p>Scan this QR code with your authenticator app, then enter the 6-digit code.</p>
          {setup.qrDataUrl&&<img className="stx-qr" src={setup.qrDataUrl} alt="Authenticator setup QR code"/>}
          <code>{setup.secret}</code>
          <input aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)} placeholder="6-digit code"/>
          <button className="stx-primary" disabled={busy||!code.trim()} onClick={()=>run(()=>finishRecovery('/security/2fa/confirm'))}>Verify &amp; enable</button>
        </>}
      </>}
      {modal==='manage2fa'&&<>
        <h3 id="stx-dialog-heading">Two-step verification</h3><p>Two-step verification is on.</p>
        <h4>Recovery codes</h4><p>Generate replacement backup codes if you lose access to your authenticator. Previous codes will stop working.</p>
        <button className="stx-outline" onClick={()=>open('generateRecovery')}>Generate recovery codes</button>
        <button className="stx-danger-fill" onClick={()=>open('disable2fa')}>Disable two-step verification</button>
      </>}
      {modal==='disable2fa'&&<>
        <h3 id="stx-dialog-heading">Disable two-step verification</h3><p>Enter your authenticator or recovery code to confirm.</p>
        <input aria-label="Authenticator or recovery code" value={code} onChange={e=>setCode(e.target.value)} placeholder="Authenticator or recovery code"/>
        <button className="stx-danger-fill" disabled={busy||!code.trim()} onClick={()=>run(async()=>{await post('/security/2fa/disable',{code:code.trim()});close();await refreshSecurity();})}>Disable 2FA</button>
      </>}
      {modal==='generateRecovery'&&<>
        <h3 id="stx-dialog-heading">Generate recovery codes</h3><p>Enter a current authenticator code to replace your recovery codes.</p>
        <input aria-label="6-digit code" inputMode="numeric" autoComplete="one-time-code" value={code} onChange={e=>setCode(e.target.value)} placeholder="6-digit code"/>
        <button className="stx-primary" disabled={busy||!code.trim()} onClick={()=>run(()=>finishRecovery('/security/recovery-codes'))}>Generate codes</button>
      </>}
      {modal==='recovery'&&<>
        <h3 id="stx-dialog-heading">Save your recovery codes</h3><p>Each code can be used once. Store them somewhere safe.</p>
        <div className="stx-codes">{recovery.map(x=><code key={x}>{x}</code>)}</div>
        <button className="stx-primary" disabled={busy} onClick={close}>Done</button>
      </>}
      {modal==='password'&&<PasswordForm busy={busy} run={run} done={async()=>{close();await refreshSecurity();}}/>}
    </SettingsDialog>}
  </div>;
}
function PasswordForm({busy,run,done}) {
  const [current,setCurrent]=useState(''),[next,setNext]=useState(''),[confirm,setConfirm]=useState(''),[error,setError]=useState('');
  const go=e=>{
    e.preventDefault();setError('');
    if(next.length<8)return setError('New password must be at least 8 characters.');
    if(next!==confirm)return setError('Passwords do not match.');
    run(async()=>{const r=await post('/auth/change-password',{currentPassword:current,newPassword:next});if(r.accessToken)apiClient.setTokens(r.accessToken,r.refreshToken);await done();});
  };
  return <form className="stx-password-form" onSubmit={go}>
    <h3 id="stx-dialog-heading">Change password</h3>{error&&<div className="stx-error" role="alert">{error}</div>}
    <input type="password" aria-label="Current password" placeholder="Current password" autoComplete="current-password" required value={current} onChange={e=>setCurrent(e.target.value)}/>
    <input type="password" aria-label="New password" placeholder="New password" autoComplete="new-password" required value={next} onChange={e=>setNext(e.target.value)}/>
    <input type="password" aria-label="Confirm new password" placeholder="Confirm new password" autoComplete="new-password" required value={confirm} onChange={e=>setConfirm(e.target.value)}/>
    <button className="stx-primary" disabled={busy} type="submit">Change password</button>
  </form>;
}
