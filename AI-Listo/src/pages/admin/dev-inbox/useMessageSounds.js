import {useCallback,useEffect,useRef,useState} from 'react';

// One short locally generated chime; no external asset, no autoplay before
// first gesture. The event cursor is managed independently of the toggle.
export function createDingPlayer(){
  let context=null,nextTime=0;const nodes=new Set();
  function mute(){for(const node of nodes){try{node.stop();}catch{}}nodes.clear();nextTime=0;}
  async function unlock(){
    const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return false;
    try{if(!context||context.state==='closed')context=new AC();if(context.state!=='running')await context.resume();return context.state==='running';}catch{return false;}
  }
  function play(count=1){
    if(!context||context.state!=='running')return;
    // Schedule each ding without overlapping. Pending sounds are canceled on mute.
    for(let i=0;i<count;i++){
      const at=Math.max(context.currentTime+.01,nextTime),osc=context.createOscillator(),gain=context.createGain();
      osc.type='sine';osc.frequency.setValueAtTime(740,at);osc.frequency.exponentialRampToValueAtTime(520,at+.19);
      gain.gain.setValueAtTime(.0001,at);gain.gain.exponentialRampToValueAtTime(.065,at+.025);gain.gain.exponentialRampToValueAtTime(.0001,at+.25);
      osc.connect(gain);gain.connect(context.destination);nodes.add(osc);osc.onended=()=>{nodes.delete(osc);osc.disconnect();gain.disconnect();};osc.start(at);osc.stop(at+.26);nextTime=at+.34;
    }
  }
  function close(){mute();try{context?.close()?.catch(()=>{});}catch{}context=null;}
  return {unlock,play,mute,close};
}

export default function useMessageSounds(req,actor,onError){
  const key='cortexa_di_sounds_'+actor.kind+'_'+actor.id;
  const readLocal=()=>{try{return localStorage.getItem(key)!=='false';}catch{return true;}};
  const [enabled,setEnabled]=useState(readLocal),enabledRef=useRef(enabled),player=useRef(null),changed=useRef(false),saving=useRef(false),ready=useRef(false);
  if(!player.current)player.current=createDingPlayer();
  const apply=useCallback(v=>{enabledRef.current=v;setEnabled(v);try{localStorage.setItem(key,String(v));}catch{}if(!v)player.current.mute();},[key]);
  useEffect(()=>{
    let alive=true;req('/preferences').then(p=>{if(alive&&!changed.current&&typeof p.message_sounds==='boolean')apply(p.message_sounds);}).catch(()=>{}).finally(()=>{if(alive)ready.current=true;});
    function unlock(){if(enabledRef.current)void player.current.unlock();}
    // User gesture may happen anywhere within Dev Inbox, including tabs.
    const gesture=e=>{if(e.target.closest?.('.di-root,.di-modal'))unlock();};
    document.addEventListener('click',gesture,true);document.addEventListener('keydown',gesture,true);
    return()=>{alive=false;document.removeEventListener('click',gesture,true);document.removeEventListener('keydown',gesture,true);player.current.close();};
  },[req,apply]);
  async function toggle(){
    if(saving.current)return;const previous=enabledRef.current,next=!previous;
    changed.current=true;saving.current=true;apply(next);
    if(next){void player.current.unlock().then(ok=>{if(ok&&enabledRef.current)player.current.play(1);});}
    try{await req('/preferences',{method:'PATCH',body:{message_sounds:next}});}
    catch(e){apply(previous);onError(e.message||'Could not save message sound preference');}
    finally{saving.current=false;}
  }
  const notify=useCallback(count=>{if(ready.current&&enabledRef.current&&count>0)player.current.play(count);},[]);
  return {enabled,toggle,notify};
}
