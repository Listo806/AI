import { useEffect, useState } from 'react';

// Presence is page-scoped, not login-scoped. Separate browser views can be
// active together; a reconnect or bfcache restore gets a fresh lease.
export default function usePresence(req, onAuthError) {
  const [contacts,setContacts]=useState([]);
  const [online,setOnline]=useState({});
  useEffect(()=>{
    let alive=true, suspended=false, view=crypto.randomUUID(), flight=null;
    let roster='', lastProfiles=0;
    setContacts([]);setOnline({});
    const auth=e=>{if(alive&&(e.status===401||e.status===403))onAuthError(e);};
    async function tick(){
      if(!alive||suspended||flight||!navigator.onLine)return;
      const controller=new AbortController(), current=view;
      flight=controller;
      const timeout=setTimeout(()=>{if(flight===controller){setOnline({});controller.abort();flight=null;}},10000);
      const valid=()=>alive&&!suspended&&view===current&&!controller.signal.aborted;
      try{
        const result=await req('/presence',{method:'POST',body:{view_id:current,state:'open'},signal:controller.signal});
        if(!valid())return;
        const peers=result.peers||[];
        const next=peers.map(p=>p.id).sort().join(',');
        setOnline(Object.fromEntries(peers.map(p=>[p.id,!!p.online])));
        // Drop revoked contacts immediately, even before a profile refresh.
        const ids=new Set(peers.map(p=>p.id));
        setContacts(prev=>prev.filter(p=>ids.has(p.id)));
        if(next!==roster||Date.now()-lastProfiles>=30000){
          const data=await req('/contacts',{signal:controller.signal});
          if(!valid())return;
          setContacts(data.filter(p=>ids.has(p.id)));
          roster=next;lastProfiles=Date.now();
        }
      }catch(e){
        if(valid()){setOnline({});auth(e);}
      }finally{clearTimeout(timeout);if(flight===controller)flight=null;}
    }
    function close(){
      if(suspended)return;
      suspended=true;
      flight?.abort();flight=null;
      // A keepalive request is best-effort (including cross-origin unload).
      // The backend lease expires even when this cannot be delivered.
      void req('/presence',{method:'POST',body:{view_id:view,state:'close'},keepalive:true}).catch(()=>{});
    }
    function resume(){
      if(!alive)return;
      if(suspended){view=crypto.randomUUID();suspended=false;roster='';lastProfiles=0;}
      void tick();
    }
    const offline=()=>{flight?.abort();flight=null;setOnline({});};
    window.addEventListener('pagehide',close);
    window.addEventListener('pageshow',resume);
    window.addEventListener('online',resume);
    window.addEventListener('offline',offline);
    document.addEventListener('visibilitychange',tick);
    const timer=setInterval(tick,4000);
    void tick();
    return ()=>{
      alive=false;close();clearInterval(timer);
      window.removeEventListener('pagehide',close);window.removeEventListener('pageshow',resume);
      window.removeEventListener('online',resume);window.removeEventListener('offline',offline);
      document.removeEventListener('visibilitychange',tick);
    };
  },[req,onAuthError]);
  // Do not present a stale green status after a failed network request.
  return {contacts,online};
}
