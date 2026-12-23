import {useCallback,useEffect,useRef} from 'react';

// One short locally generated chime; no external asset, no autoplay before
// first gesture. The event cursor is managed by Inbox.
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

export default function useMessageSounds(){
  const player=useRef(null),unlocked=useRef(false);
  if(!player.current)player.current=createDingPlayer();
  useEffect(()=>{
    let alive=true;
    const gesture=e=>{if(e.target.closest?.('.di-root,.di-modal'))void player.current.unlock().then(ok=>{if(alive&&ok)unlocked.current=true;});};
    document.addEventListener('click',gesture,true);document.addEventListener('keydown',gesture,true);
    return()=>{alive=false;unlocked.current=false;document.removeEventListener('click',gesture,true);document.removeEventListener('keydown',gesture,true);player.current.close();};
  },[]);
  const notify=useCallback(count=>{
    if(unlocked.current&&count>0)void player.current.unlock().then(ok=>{if(ok&&unlocked.current)player.current.play(count);});
  },[]);
  return {notify};
}
