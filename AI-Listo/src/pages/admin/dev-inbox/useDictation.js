import { useEffect, useRef, useState } from 'react';

// Server transcription is preferred when configured; native speech is retained
// for installations without a server key. Text is appended only to the editor.
export default function useDictation(onError,{enabled=false,transcribe}={}) {
  const current=useRef(null);
  const [listening,setListening]=useState(null),[interim,setInterim]=useState(''),[phase,setPhase]=useState('');
  function release(rec){
    clearTimeout(rec?.timer);rec?.stream?.getTracks().forEach(t=>t.stop());
  }
  function cancel(){
    const rec=current.current;current.current=null;
    if(rec){release(rec);rec.abort?.abort();try{rec.speech?.abort();}catch{}try{if(rec.recorder?.state!=='inactive')rec.recorder?.stop();}catch{}}
    setListening(null);setInterim('');setPhase('');
  }
  useEffect(()=>()=>{const rec=current.current;current.current=null;if(rec){release(rec);rec.abort?.abort();try{rec.speech?.abort();}catch{}try{if(rec.recorder?.state!=='inactive')rec.recorder?.stop();}catch{}}},[]);
  function complete(rec){if(current.current!==rec)return;release(rec);current.current=null;setListening(null);setInterim('');setPhase('');}
  function fail(rec,msg){if(current.current!==rec)return;complete(rec);onError(msg);}
  function stop(){
    const rec=current.current;if(!rec)return;
    if(rec.speech){try{rec.speech.stop();return;}catch{cancel();return;}}
    if(rec.recorder?.state==='recording'){clearTimeout(rec.timer);setPhase('transcribing');try{rec.recorder.stop();}catch{fail(rec,'Could not finish microphone capture.');}return;}
    if(rec.stage==='capture'){cancel();}
  }
  async function record(target,append){
    const rec={stage:'capture',abort:new AbortController()};current.current=rec;setListening(target);setPhase('capture');
    try{
      const stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(current.current!==rec){stream.getTracks().forEach(t=>t.stop());return;}
      rec.stream=stream;
      const supported=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus'].find(m=>window.MediaRecorder.isTypeSupported?.(m));
      const recorder=new window.MediaRecorder(stream,supported?{mimeType:supported,audioBitsPerSecond:64000}:{audioBitsPerSecond:64000});
      rec.recorder=recorder;const chunks=[];let bytes=0,oversize=false;
      recorder.ondataavailable=e=>{
        if(current.current!==rec||!e.data?.size)return;
        bytes+=e.data.size;if(bytes>8*1024*1024){oversize=true;stop();return;}chunks.push(e.data);
      };
      recorder.onerror=()=>{fail(rec,'Microphone capture failed. Check your recording device and retry.');};
      recorder.onstop=async()=>{
        release(rec);
        if(current.current!==rec)return;
        rec.stage='transcribing';setPhase('transcribing');
        if(oversize){fail(rec,'Recording exceeds 8 MB. Please record a shorter clip.');return;}
        const type=recorder.mimeType||chunks[0]?.type||'audio/webm';
        const blob=new Blob(chunks,{type});
        if(!blob.size){fail(rec,'No audio captured. Please speak and try again.');return;}
        try{
          const data=await transcribe(target,blob,rec.abort.signal);
          if(current.current!==rec)return;
          if(data?.text?.trim()){append(data.text.trim());complete(rec);}
          else fail(rec,'Microphone capture succeeded, but no speech was recognized. Try again.');
        }catch(e){if(e.name!=='AbortError')fail(rec,'Microphone capture succeeded. '+(e.message||'Speech-to-text request failed.'));}
      };
      recorder.start(1000);rec.stage='recording';setPhase('recording');
      rec.timer=setTimeout(()=>{if(current.current===rec)stop();},60000);
    }catch(e){
      const message=e.name==='NotAllowedError'?'Microphone capture denied. Allow microphone access for this site.':e.name==='NotFoundError'?'Microphone capture failed: no microphone found.':'Microphone capture failed: '+(e.name||'unknown error')+'. Check the device and try again.';
      fail(rec,message);
    }
  }
  function native(target,append){
    const Speech=window.SpeechRecognition||window.webkitSpeechRecognition;
    if(!Speech){onError('Speech recognition is not supported. Configure server transcription or try Chrome/Edge.');return;}
    const speech=new Speech(),rec={speech,stage:'native'};current.current=rec;setListening(target);setPhase('capture');
    speech.continuous=true;speech.interimResults=true;speech.lang=document.documentElement.lang||navigator.language||'en-US';
    speech.onaudiostart=()=>{if(current.current===rec)setPhase('recording');};
    speech.onstart=()=>{if(current.current===rec)setPhase('recording');};
    speech.onresult=e=>{
      if(current.current!==rec)return;
      let final='',partial='';for(let i=e.resultIndex;i<e.results.length;i++){const value=e.results[i][0].transcript;if(e.results[i].isFinal)final+=value;else partial+=value;}
      if(final.trim())append(final.trim());setInterim(partial);
    };
    speech.onerror=e=>{
      if(current.current!==rec)return;
      if(e.error==='aborted'){complete(rec);return;}
      const messages={network:'Browser speech-to-text failed (network). Enable server transcription to bypass the browser service.', 'not-allowed':'Microphone capture or recognition permission denied.', 'service-not-allowed':'Browser speech service is blocked.', 'audio-capture':'Microphone capture failed: no microphone available.', 'no-speech':'No speech was detected.'};
      fail(rec,messages[e.error]||('Browser dictation failed: '+e.error));try{speech.abort();}catch{}
    };
    speech.onend=()=>complete(rec);
    try{speech.start();}catch(e){fail(rec,e.message||'Unable to start dictation');}
  }
  function toggle(target,append){
    if(current.current){stop();return;}
    onError('');
    if(enabled&&navigator.mediaDevices?.getUserMedia&&window.MediaRecorder&&transcribe)void record(target,append);
    else native(target,append);
  }
  return {listening,interim,phase,toggle,stop,cancel};
}
