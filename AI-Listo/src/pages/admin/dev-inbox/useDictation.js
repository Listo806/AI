import { useEffect, useRef, useState } from 'react';

// Appends finalized transcripts to the editable draft. Never sends/saves.
export default function useDictation(onError) {
  const recognition = useRef(null);
  const generation = useRef(0);
  const [listening,setListening] = useState(null);
  const [interim,setInterim] = useState('');
  function stop() {
    const rec=recognition.current;
    if(rec) {
      // stop() allows the service to emit any final pending transcript.
      try { rec.stop(); return; } catch { recognition.current=null; }
    }
    setListening(null); setInterim('');
  }
  function cancel() {
    generation.current++; const rec=recognition.current; recognition.current=null;
    if(rec) { try { rec.abort(); } catch {} }
    setListening(null); setInterim('');
  }
  useEffect(()=>()=>{ generation.current++; try { recognition.current?.abort(); } catch {} },[]);
  function toggle(target,append) {
    if(recognition.current) { stop(); return; }
    onError('');
    const Speech=window.SpeechRecognition || window.webkitSpeechRecognition;
    if(!Speech) { onError('Live dictation is not supported by this browser. Try Chrome or Edge over HTTPS.'); return; }
    const rec=new Speech(), epoch=++generation.current;
    recognition.current=rec; rec.continuous=true; rec.interimResults=true;
    rec.lang=document.documentElement.lang || navigator.language || 'en-US';
    rec.onstart=()=> { if(epoch===generation.current) setListening(target); };
    rec.onresult=e=>{
      if(epoch!==generation.current) return;
      let final='',partial='';
      for(let i=e.resultIndex;i<e.results.length;i++) {
        const value=e.results[i][0].transcript;
        if(e.results[i].isFinal) final+=value; else partial+=value;
      }
      if(final.trim()) append(final.trim());
      setInterim(partial);
    };
    rec.onerror=e=>{
      if(epoch!==generation.current)return;
      // Reset immediately even if the browser service never emits onend.
      // A failed recognition session must not block Send or future dictation.
      cancel();
      if(e.error==='aborted')return;
      const messages={
        'network':'Voice dictation service is unavailable. Check your connection and retry, or type your message.',
        'not-allowed':'Microphone access was denied. Allow microphone access for this site and try again.',
        'service-not-allowed':'Voice dictation is blocked by the browser. Check browser speech and microphone permissions.',
        'audio-capture':'No microphone is available. Check your microphone settings.',
        'no-speech':'No speech was detected. Try dictation again.',
      };
      onError(messages[e.error]||('Dictation could not start: '+e.error+'. Try again.'));
    };
    rec.onend=()=>{ if(epoch===generation.current) { recognition.current=null;setListening(null);setInterim(''); } };
    try { rec.start(); setListening(target); } catch(e) { cancel();onError(e.message || 'Unable to start dictation'); }
  }
  return {listening,interim,toggle,stop,cancel};
}
