import { useEffect, useState } from 'react';

// Presence is page-scoped, not login-scoped. Separate browser views can be
// active together; a reconnect or bfcache restore gets a fresh lease.
export default function usePresence(req, onAuthError) {
  const [contacts,setContacts]=useState([]);
  const [online,setOnline]=useState({});
  const [connectionStatus,setConnectionStatus]=useState('checking');
  useEffect(()=>{
    let alive=true, suspended=false, view=crypto.randomUUID(), flight=null;
    let roster='', lastProfiles=0, lastWarning='';
    setContacts([]);setOnline({});setConnectionStatus('checking');
    const unavailable=()=>{setOnline({});setConnectionStatus('unavailable');};
    const warn=(endpoint,error)=>{
      // Log endpoint/status only, never tokens, peer IDs or message data.
      const status=error?.status||'network/timeout';
      const key=endpoint+':'+status;
      if(lastWarning!==key){lastWarning=key;console.warn('Dev Inbox presence request failed',{endpoint,status});}
    };
    const auth=e=>{if(alive&&(e.status===401||e.status===403))onAuthError(e);};
    async function tick(){
      if(!alive||suspended||flight)return;
      if(!navigator.onLine){unavailable();return;}
      const controller=new AbortController(), current=view;
      flight=controller;
      const timeout=setTimeout(()=>{if(flight===controller){unavailable();warn('/presence',null);controller.abort();flight=null;}},10000);
      const valid=()=>alive&&!suspended&&view===current&&!controller.signal.aborted;
      let endpoint='/presence';
      try{
        const result=await req('/presence',{method:'POST',body:{view_id:current,state:'open'},signal:controller.signal});
        if(!valid())return;
        const peers=result.peers||[];
        const next=peers.map(p=>p.id).sort().join(',');
        setOnline(Object.fromEntries(peers.map(p=>[p.id,!!p.online])));
        setConnectionStatus('live');
        // Drop revoked contacts immediately, even before a profile refresh.
        const ids=new Set(peers.map(p=>p.id));
        setContacts(prev=>prev.filter(p=>ids.has(p.id)));
        if(next!==roster||Date.now()-lastProfiles>=30000){
          endpoint='/contacts';
          const data=await req('/contacts',{signal:controller.signal});
          if(!valid())return;
          setContacts(data.filter(p=>ids.has(p.id)));
          roster=next;lastProfiles=Date.now();
        }
        lastWarning='';
      }catch(e){
        if(valid()){unavailable();warn(endpoint,e);auth(e);}
      }finally{clearTimeout(timeout);if(flight===controller)flight=null;}
    }
    function close(){
      if(suspended)return;
      suspended=true;
      flight?.abort();flight=null;
      if(alive){setOnline({});setConnectionStatus('checking');}
      // A keepalive request is best-effort (including cross-origin unload).
      // The backend lease expires even when this cannot be delivered.
      void req('/presence',{method:'POST',body:{view_id:view,state:'close'},keepalive:true}).catch(()=>{});
    }
    function resume(){
      if(!alive)return;
      if(suspended){view=crypto.randomUUID();suspended=false;roster='';lastProfiles=0;}
      void tick();
    }
    const offline=()=>{flight?.abort();flight=null;unavailable();};
    // On returning to a foreground tab or regaining window focus, update now
    // rather than waiting for a background-throttled timer.
    const visible=()=>{if(document.visibilityState==='visible')resume();};
    window.addEventListener('pagehide',close);
    window.addEventListener('pageshow',resume);
    window.addEventListener('online',resume);
    window.addEventListener('offline',offline);
    window.addEventListener('focus',resume);
    document.addEventListener('visibilitychange',visible);
    const timer=setInterval(tick,4000);
    void tick();
    return ()=>{
      alive=false;close();clearInterval(timer);
      window.removeEventListener('pagehide',close);window.removeEventListener('pageshow',resume);
      window.removeEventListener('online',resume);window.removeEventListener('offline',offline);
      window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',visible);
    };
  },[req,onAuthError]);
  // Do not present a stale green status after a failed network request.
  return {contacts,online,connectionStatus};
}
