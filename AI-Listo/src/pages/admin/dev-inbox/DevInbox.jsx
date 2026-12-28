import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { applyHead } from '../../../seo/head';
import { inboxRequest, getDevToken, setDevToken } from './devInboxApi';
import useDictation from './useDictation';
import useMessageSounds from './useMessageSounds';
import NoteEditor,{insertDictationAt} from './NoteEditor';
import usePresence from './usePresence';
import { accountPhoto } from '../../account/accountIdentity';
import './DevInbox.css';

const tabs=['Conversations','Notes'];
const paths={ trash:'M3 6h18M9 6V3h6v3m4 0-1 15H6L5 6m5 4v7m4-7v7', mic:'M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3ZM5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8',search:'M21 21l-4.3-4.3M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0',clip:'m21.4 11.6-9.2 9.2a6 6 0 0 1-8.5-8.5l10-10a4 4 0 0 1 5.7 5.7l-10 10a2 2 0 1 1-2.8-2.8l9.2-9.2',copy:'M8 8h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2ZM16 8V4a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h4',keyboard:'M3 5h18a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM6 9h1m3 0h1m3 0h1m3 0h1M6 13h1m3 0h1m3 0h1m3 0h1M7 16h10',pin:'m16 3 5 5-4 2-1 5-3 3-3-3-5 6-1-1 6-5-3-3 3-3 5-1z',file:'M6 2h8l5 5v15H6zM14 2v6h5M9 13h7M9 17h7',messages:'M21 11a8 8 0 0 1-8 8H8l-5 3 1-6a8 8 0 0 1 7-13h2a8 8 0 0 1 8 8Z',close:'m6 6 12 12M18 6 6 18',chevron:'m9 5 7 7-7 7',plus:'M12 5v14M5 12h14',download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5'};
function Icon({name,size=20}) {return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={paths[name]}/></svg>;}
const fmtTime=v=>v?new Date(v).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'';
const fmtThreadTime=v=>{if(!v)return '';const d=new Date(v);return d.toDateString()===new Date().toDateString()?fmtTime(v):d.toLocaleDateString([], {month:'short',day:'numeric'});};
const peerName=p=>p?.name?.trim()||p?.email?.split('@')[0].replace(/[._-]+/g,' ').replace(/\b\w/g,c=>c.toUpperCase())||'Chat';
function PresenceDot({online,connectionStatus}) {
  const isOnline=connectionStatus==='live'&&!!online;
  const label=isOnline?'Online in Dev Inbox':connectionStatus==='checking'?'Checking Dev Inbox status':connectionStatus==='unavailable'?'Dev Inbox status unavailable':'Offline';
  return <span className={'di-presence-dot '+(isOnline?'is-online':'')} title={label} role="img" aria-label={label}/>;
}
function ContactAvatar({person}) {
  const photo=accountPhoto(person),[failed,setFailed]=useState(false);
  useEffect(()=>setFailed(false),[photo]);
  return <span className="di-peer-avatar">{photo&&!failed?<img src={photo} alt="" onError={()=>setFailed(true)} referrerPolicy="no-referrer"/>:peerName(person).split(/\s+/).slice(0,2).map(v=>v.charAt(0)).join('').toUpperCase()}</span>;
}
const fmtSize=v=>v>=1024*1024?(v/(1024*1024)).toFixed(1)+' MB':Math.max(1,Math.round(v/1024))+' KB';
const blankNote={id:'',title:'',body:'',images:[]};
const noteImageSignature=n=>JSON.stringify((n.images||[]).map(i=>[i.id,i.position]));
function FilePreview({file,onRemove}) {
  const [url,setUrl]=useState('');
  useEffect(()=>{if(/^image\/(png|jpeg|gif|webp)$/.test(file.type)){const u=URL.createObjectURL(file);setUrl(u);return()=>URL.revokeObjectURL(u);}},[file]);
  return <div className="di-preview">{url?<img src={url} alt="Attachment preview"/>:<Icon name="file" size={28}/>}<span><strong>{file.name}</strong><small>{fmtSize(file.size)}</small></span><button type="button" className="di-icon" aria-label={'Remove '+file.name} onClick={onRemove}><Icon name="close"/></button></div>;
}

function Modal({title,children,onClose,busy}) {
  const ref=useRef(null);
  useEffect(()=>{const old=document.activeElement;ref.current?.showModal();return()=>{ref.current?.close();old?.focus?.();};},[]);
  return <dialog className={"di-modal "+(title==="Manage access"?"di-access-modal":"")} aria-label={title} ref={ref} onCancel={e=>{e.preventDefault();if(!busy)onClose();}}><div className="di-modal-head"><h2>{title}</h2><button className="di-icon" aria-label="Close dialog" disabled={busy} onClick={onClose}><Icon name="close"/></button></div>{children}</dialog>;
}

function Inbox({mode,actor,onLogout,onAccessLost,initialConversation=''}) {
  const admin=actor.kind==='admin';
  const [tab,setTab]=useState('Chat'),[rightTab,setRightTab]=useState('Conversations'),[conversations,setConversations]=useState([]),[selected,setSelected]=useState(initialConversation);
  const [messages,setMessages]=useState([]),[more,setMore]=useState(false),[historical,setHistorical]=useState(false),[anchor,setAnchor]=useState('');
  const [draft,setDraft]=useState(''),[files,setFiles]=useState([]),[conversationQuery,setConversationQuery]=useState('');
  const [searchOpen,setSearchOpen]=useState(false),searchInput=useRef(null);
  useEffect(()=>{if(searchOpen&&rightTab==='Conversations')searchInput.current?.focus();},[searchOpen,rightTab]);
  const [noteOpen,setNoteOpen]=useState(false),[notes,setNotes]=useState([]),[note,setNote]=useState(blankNote),[saved,setSaved]=useState(blankNote),[noteRevision,bumpNoteRevision]=useState(0);
  const [dialog,setDialog]=useState(null),[field,setField]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[loaded,setLoaded]=useState(false);
  const [devPeer,setDevPeer]=useState(''),[chatLoading,setChatLoading]=useState(false),[deleteTarget,setDeleteTarget]=useState(null);
  const devPeerRef=useRef(''),thread=useRef(null),chatInput=useRef(null),noteInput=useRef(null),fileInput=useRef(null),selectedRef=useRef(selected),requestEpoch=useRef(0),messageSeq=useRef(0),listSeq=useRef(0),olderLoading=useRef(false),loadInFlight=useRef(false),busyRef=useRef(false),lastScroll=useRef('');
  const [pinned,setPinned]=useState([]),[pinnedMore,setPinnedMore]=useState(false),[accessRows,setAccessRows]=useState([]),[accessMenu,setAccessMenu]=useState(''),[inviteScope,setInviteScope]=useState('conversation');
  const [transcriptionEnabled,setTranscriptionEnabled]=useState(null);
  const [quickMode,setQuickMode]=useState(admin&&!initialConversation),[quickRecipient,setQuickRecipient]=useState(''),[carryDraft,setCarryDraft]=useState(false),[newVisibility,setNewVisibility]=useState('direct');
  const [recipientChoices,setRecipientChoices]=useState([]),[recipientId,setRecipientId]=useState(''),[recipientsReady,setRecipientsReady]=useState(false);
  const req=useCallback((path,opts)=>inboxRequest(mode,path,{...opts,expectedAdminId:mode==='admin'?actor.id:undefined}),[mode,actor.id]);
  useEffect(()=>{let alive=true;req('/transcription/status').then(v=>{if(alive)setTranscriptionEnabled(!!v.enabled);}).catch(()=>{if(alive)setTranscriptionEnabled(false);});return()=>{alive=false;};},[req]);
  const transcribe=useCallback((target,blob,signal)=>{
    const form=new FormData();form.append('target',target);
    if(target==='chat')form.append('conversation_id',selectedRef.current);
    form.append('audio',blob,'recording.'+(blob.type.includes('mp4')?'m4a':blob.type.includes('ogg')?'ogg':'webm'));
    return req('/transcribe',{method:'POST',body:form,signal});
  },[req]);
  const dictation=useDictation(setError,{enabled:transcriptionEnabled,transcribe});
  const sound=useMessageSounds();
  const active=conversations.find(c=>c.id===selected);
  const activeId=active?.id;
  const direct=active?.visibility==='direct';
  const quickDraft=admin&&quickMode&&!active;
  const canCompose=(quickDraft&&!!quickRecipient)||!!active&&(!direct||active.recipient_active);
  const canSend=canCompose&&(!quickMode||!!quickRecipient&&recipientsReady&&recipientChoices.some(d=>d.id===quickRecipient));
  const quickExisting=quickMode&&conversations.find(c=>c.is_quick&&c.recipient_id===quickRecipient);
  const lockedInviteEmail=inviteScope==='conversation'&&direct?active.recipient_email||'':'';
  const existingRecipient=inviteScope==='conversation'&&direct&&active.recipient_active;
  const dirty=note.title!==saved.title || note.body!==saved.body || noteImageSignature(note)!==noteImageSignature(saved);
  const matchingConversations=conversations.filter(c=>(c.name+' '+(c.last_message||'')+' '+(c.recipient_email||'')).toLowerCase().includes(conversationQuery.trim().toLowerCase()));
  const loadNoteImage=useCallback(id=>req('/notes/'+encodeURIComponent(note.id)+'/images/'+encodeURIComponent(id),{binary:true}),[req,note.id]);
  const fail=useCallback(e=>{setError(e.message||'Something went wrong');if(e.status===401&&mode==='dev')onLogout?.(false);if(mode==='admin'&&(e.status===401||e.status===403))onAccessLost?.(e.message);},[mode,onLogout,onAccessLost]);
  const presenceFail=useCallback(e=>{if(e.status===401||e.status===403)fail(e);},[fail]);
  const {contacts,online,connectionStatus}=usePresence(req,presenceFail);
  const people=admin?recipientChoices.map(d=>contacts.find(p=>p.id===d.id)||d):contacts;
  const activePeerId=admin?(quickMode?quickRecipient:direct?active?.recipient_id:''):(active?.admin_id||devPeer);
  const peer=people.find(p=>p.id===activePeerId);
  const chatName=quickMode&&peer?peerName(peer):active?.is_quick&&peer?peerName(peer):active?.name||(!admin&&peer?peerName(peer):'Chat');
  const visiblePinned=pinned.filter(r=>conversations.some(c=>c.id===r.conversation_id));
  const refreshList=useCallback(async()=>{
    const seq=++listSeq.current;
    const data=await req('/conversations');
    if(seq!==listSeq.current)return;
    setConversations(data);setLoaded(true);
    if(!admin&&!selectedRef.current&&data.length) {
      const room=devPeerRef.current?data.find(c=>c.admin_id===devPeerRef.current&&c.is_quick)||data.find(c=>c.admin_id===devPeerRef.current&&c.visibility==='direct'):data[0];
      if(room){selectedRef.current=room.id;setSelected(room.id);}
    }
  },[req,admin]);
  useEffect(()=>{
    let alive=true;
    refreshList().catch(e=>{if(alive) fail(e);});
    const timer=setInterval(()=>refreshList().catch(e=>{if(alive)fail(e);}),6000);
    return()=>{alive=false;clearInterval(timer);listSeq.current++;};
  },[refreshList,fail]);
  const refreshRecipients=useCallback(async()=>{
    if(!admin)return;
    const choices=await req('/eligible-developers');
    setRecipientChoices(choices);setRecipientsReady(true);
    setQuickRecipient(old=>old|| (choices.length===1?choices[0].id:''));
  },[admin,req]);
  useEffect(()=>{
    if(!admin)return;
    void refreshRecipients().catch(fail);
    const timer=setInterval(()=>refreshRecipients().catch(fail),6000);
    return()=>clearInterval(timer);
  },[admin,refreshRecipients,fail]);
  // Existing quick conversations are resumed, never converted from named/shared rooms.
  useEffect(()=>{
    if(!quickMode||busyRef.current)return;
    const id=quickExisting?.id||'';
    if(id===selectedRef.current)return;
    requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
    selectedRef.current=id;setSelected(id);setMessages([]);setAnchor('');setHistorical(false);setMore(false);setChatLoading(false);lastScroll.current='';
  },[quickMode,quickExisting?.id,busy]);
  useEffect(()=>{
    if(admin&&tab==='Chat'&&quickMode&&!busy)chatInput.current?.focus();
  },[admin,tab,quickMode,busy,quickRecipient]);
  const loadMessages=useCallback(async(id,at='',poll=false)=>{
    if(!id||loadInFlight.current&&poll)return;
    const epoch=requestEpoch.current,seq=++messageSeq.current;
    loadInFlight.current=true;
    if(!poll)setChatLoading(true);
    try {
      const data=await req('/conversations/'+encodeURIComponent(id)+'/messages'+(at?'?around='+encodeURIComponent(at):''));
      if(epoch!==requestEpoch.current||seq!==messageSeq.current||id!==selectedRef.current)return;
      setMessages(prev=>{
        if(!poll||!prev.length)return data.messages;
        const first=data.messages[0]?.id;
        const retained=prev.filter(m=>data.more&&first&&BigInt(m.id)<BigInt(first));
        const merged=Array.from(new Map([...retained,...data.messages].map(m=>[m.id,m])).values()).sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
        return JSON.stringify(merged)===JSON.stringify(prev)?prev:merged;
      });
      if(!poll){setMore(data.more);setHistorical(data.historical);}
      if(!at&&data.messages.length&&!document.hidden){
        await req('/conversations/'+id+'/read',{method:'POST',body:{last:String(data.messages.at(-1).id)}});
        if(epoch===requestEpoch.current&&seq===messageSeq.current&&selectedRef.current===id) setConversations(prev=>prev.map(c=>c.id===id?{...c,unread:false}:c));
      }
    } finally {
      if(seq===messageSeq.current){loadInFlight.current=false;setChatLoading(false);}
    }
  },[req]);
  useEffect(()=>{
    if(tab!=='Chat'||!selected||!activeId)return;
    loadMessages(selected,anchor).catch(fail);
    const refreshVisible=()=>{if(!anchor&&!document.hidden)loadMessages(selected,'',true).catch(fail);};
    const timer=setInterval(refreshVisible,5000);
    document.addEventListener('visibilitychange',refreshVisible);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',refreshVisible);messageSeq.current++;loadInFlight.current=false;};
  },[tab,selected,activeId,anchor,loadMessages,fail]); // anchor explicitly controls historical mode
  const pinnedSeq=useRef(0);
  const accessibleIds=conversations.map(c=>c.id).sort().join(',');
  const refreshPinned=useCallback(async(before='')=>{
    const seq=++pinnedSeq.current;const data=await req('/pinned'+(before?'?before='+encodeURIComponent(before):''));
    if(seq!==pinnedSeq.current)return;
    if(!Array.isArray(data.items))throw Error('Could not load pinned updates. Update the Dev Inbox backend.');
    setPinned(prev=>before?Array.from(new Map([...prev,...data.items].map(m=>[m.message_id,m])).values()):data.items);
    setPinnedMore(data.more);
  },[req]);
  useEffect(()=>{if(rightTab!=='Conversations')return;refreshPinned().catch(fail);return()=>{pinnedSeq.current++;};},[rightTab,refreshPinned,fail,accessibleIds]);
  // A single cursor per signed-in inbox; bootstrap is silent, reconnects
  // continue from the same cursor. Poll even when the document is hidden.
  const eventHandler=useRef(null);
  eventHandler.current=events=>{
    const removed=new Set(events.filter(e=>e.event_type==='delete').map(e=>String(e.message_id)));
    const updates=new Map(events.filter(e=>e.event_type==='pin').map(e=>[String(e.message_id),e.pinned]));
    const relevant=events.filter(e=>e.conversation_id===selectedRef.current);
    if(relevant.some(e=>e.event_type!=='message')){
      requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;setChatLoading(false);
      setMessages(prev=>prev.filter(m=>!removed.has(String(m.id))).map(m=>updates.has(String(m.id))?{...m,pinned:updates.get(String(m.id))}:m));
      if(anchor&&removed.has(anchor)){setAnchor('');setHistorical(false);}
    }
    if(tab==='Chat'&&activeId&&relevant.length&&!anchor&&!document.hidden)void loadMessages(activeId,'',true).catch(fail);
    if(rightTab==='Conversations'&&events.some(e=>e.event_type!=='message'))void refreshPinned().catch(fail);
    const incoming=events.filter(e=>e.event_type==='message'&&e.incoming);
    if(incoming.length){
      const threads=new Set(incoming.map(e=>e.conversation_id));
      setConversations(prev=>prev.map(c=>threads.has(c.id)?{...c,unread:true}:c));
    }
    if(events.length)void refreshList().catch(fail);
    sound.notify(new Set(incoming.map(e=>String(e.message_id))).size);
  };
  useEffect(()=>{
    let alive=true,inFlight=false,cursor=null;const controller=new AbortController();
    async function poll(){
      if(inFlight||!alive)return;inFlight=true;
      try{
        let more;
        do{
          const data=await req('/activity'+(cursor===null?'':'?after='+encodeURIComponent(cursor)),{signal:controller.signal});
          if(!alive)return;
          const unique=new Map();
          if(cursor!==null)for(const e of data.events||[])if(BigInt(e.id)>BigInt(cursor))unique.set(String(e.id),e);
          const events=[...unique.values()].sort((a,b)=>BigInt(a.id)<BigInt(b.id)?-1:1);
          const next=String(data.cursor);
          if(cursor===null||BigInt(next)>BigInt(cursor))cursor=next;
          if(events.length&&BigInt(events.at(-1).id)>BigInt(cursor))cursor=String(events.at(-1).id);
          more=data.more&&events.length>0;
          if(events.length)eventHandler.current?.(events);
        }while(more&&alive);
      }catch(e){if(alive&&(e.status===401||e.status===403))fail(e);}
      finally{inFlight=false;}
    }
    void poll();const timer=setInterval(poll,3500);
    const visible=()=>{if(!document.hidden)void poll();};
    window.addEventListener('online',poll);document.addEventListener('visibilitychange',visible);
    return()=>{alive=false;controller.abort();clearInterval(timer);window.removeEventListener('online',poll);document.removeEventListener('visibilitychange',visible);};
  },[req,fail]);
  useEffect(()=>{
    if(loaded&&selected&&!activeId&&!busyRef.current){
      requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
      if(dictation.listening==='chat')dictation.cancel();setMessages([]);setFiles([]);setDraft('');setAnchor('');setHistorical(false);setMore(false);setChatLoading(false);
    }
  },[loaded,selected,activeId]);
  // Auto-grow only the composer, not the surrounding page, and keep long
  // drafts scrollable after the maximum height. No manual resize grip.
  useLayoutEffect(()=>{
    const el=chatInput.current;if(!el)return;
    el.style.height='0px';el.style.height=Math.max(39,Math.min(160,el.scrollHeight))+'px';
  },[draft,tab,activeId]);
  useEffect(()=>{
    if(tab!=='Chat'||!messages.length)return;
    const key=selected+':'+(anchor||messages.at(-1).id);
    if(key===lastScroll.current)return;
    lastScroll.current=key;
    if(anchor) document.getElementById('di-message-'+anchor)?.scrollIntoView({block:'center'});
    else if(thread.current&&!olderLoading.current)thread.current.scrollTop=thread.current.scrollHeight;
  },[messages,anchor,tab,selected]);
  const refreshNotes=useCallback(()=>req('/notes').then(setNotes),[req]);
  useEffect(()=>{if(admin&&tab==='Notes')refreshNotes().catch(fail);},[admin,tab,refreshNotes,fail]);
  function changeTab(next){
    if(busy)return;
    const center=next==='Notes'?'Notes':'Chat';
    if(center!==tab){dictation.cancel();lastScroll.current='';setError('');setNotice('');setTab(center);}
    setRightTab(next==='Notes'?'Notes':'Conversations');
  }
  function openThread(id,message=''){
    if(busy)return;lastScroll.current='';
    if(id!==selected&&(draft.trim()||files.length)&&!window.confirm('Discard the unsent message and attachments?'))return;
    setQuickMode(false);dictation.cancel();requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;selectedRef.current=id;
    if(id!==selected){setMessages([]);setDraft('');setFiles([]);}
    setAnchor(message?String(message):'');setHistorical(!!message);setSelected(id);setTab('Chat');setRightTab('Conversations');setError('');setNotice('');
  }
  function chooseQuick(id){
    if(busy)return;
    if(quickMode&&id===quickRecipient){changeTab('Conversations');return;}
    if((active||quickRecipient)&&(draft.trim()||files.length)&&!window.confirm('Discard the unsent message and attachments before changing conversations?'))return;
    setDraft('');setFiles([]);dictation.cancel();setQuickMode(true);setQuickRecipient(id);
    requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
    const existing=conversations.find(c=>c.is_quick&&c.recipient_id===id);
    selectedRef.current=existing?.id||'';setSelected(selectedRef.current);setMessages([]);setAnchor('');setHistorical(false);setMore(false);setChatLoading(false);lastScroll.current='';
    setTab('Chat');setRightTab('Conversations');setError('');setNotice('');
  }
  function openContact(person){
    if(admin){chooseQuick(person.id);return;}
    // Invitees may open only threads they already have access to. Starting a
    // new conversation remains an Admin action, as in the existing workflow.
    const rooms=conversations.filter(c=>c.admin_id===person.id);
    const room=rooms.find(c=>c.is_quick)||rooms.find(c=>c.visibility==='direct')||rooms[0];
    if(room){openThread(room.id);return;}
    if(busy||(draft.trim()||files.length)&&!window.confirm('Discard the unsent message and attachments?'))return;
    devPeerRef.current=person.id;setDevPeer(person.id);dictation.cancel();requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
    selectedRef.current='';setSelected('');setMessages([]);setDraft('');setFiles([]);setAnchor('');setHistorical(false);setMore(false);setChatLoading(false);
    changeTab('Conversations');
  }
  function attach(incoming){
    const next=Array.from(incoming);
    if(next.some(f=>f.size<=0||f.size>8*1024*1024)||files.length+next.length>3){setError('Attach up to 3 files, maximum 8 MB each.');return;}
    setFiles(prev=>[...prev,...next]);setError('');
  }
  async function action(work){if(busyRef.current)return;busyRef.current=true;setBusy(true);setError('');setNotice('');try{await work();}catch(e){fail(e);}finally{busyRef.current=false;setBusy(false);}}
  async function send(){
    if(!canSend||(!draft.trim()&&!files.length))return;
    dictation.cancel();
    await action(async()=>{
      let room=active;
      if(quickDraft){
        room=await req('/conversations/quick',{method:'POST',body:{recipient_id:quickRecipient}});
        listSeq.current++;setConversations(prev=>[room,...prev.filter(c=>c.id!==room.id)]);
        requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
        selectedRef.current=room.id;setSelected(room.id);setMessages([]);
      }
      if(!room?.id)throw Error('Choose a conversation or developer.');
      const data=new FormData();data.append('body',draft);files.forEach(f=>data.append('files',f,f.name));
      await req('/conversations/'+room.id+'/messages',{method:'POST',body:data});
      setDraft('');setFiles([]);setAnchor('');setHistorical(false);await loadMessages(room.id);await refreshList();
    });
  }
  async function older(){
    if(!messages.length||olderLoading.current)return;
    olderLoading.current=true;
    const epoch=requestEpoch.current,el=thread.current,oldHeight=el?.scrollHeight||0;
    try{const data=await req('/conversations/'+selected+'/messages?before='+messages[0].id);if(epoch!==requestEpoch.current)return;
      setMessages(prev=>Array.from(new Map([...data.messages,...prev].map(m=>[m.id,m])).values()));setMore(data.more);
      requestAnimationFrame(()=>{if(el)el.scrollTop=el.scrollHeight-oldHeight;});
    }catch(e){fail(e);}finally{requestAnimationFrame(()=>{olderLoading.current=false;});}
  }
  async function download(f){
    try{const blob=await req('/files/'+f.id,{binary:true});const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;link.download=f.name;link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
    catch(e){fail(e);}
  }
  async function pin(m){await action(async()=>{await req('/conversations/'+selected+'/messages/'+m.id+'/pin',{method:'PATCH',body:{pinned:!m.pinned}});requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;setMessages(prev=>prev.map(v=>v.id===m.id?{...v,pinned:!m.pinned}:v));setChatLoading(false);await refreshPinned();});}
  function loadEditor(n){const value={...n,images:n.images||[]};setNote(value);setSaved(value);setNoteOpen(!!(n.id||n.title));bumpNoteRevision(v=>v+1);}
  function newNote(){if(busy||dirty&&!window.confirm('Discard unsaved note changes?'))return;dictation.cancel();setField('');setDialog('note-name');setNotice('');setError('');}
  function startNamedNote(e){e.preventDefault();const title=field.trim();if(!title)return;loadEditor({...blankNote,title});setSaved(blankNote);setDialog(null);setTab('Notes');setRightTab('Notes');requestAnimationFrame(()=>noteInput.current?.focus());}
  function selectNote(id){if(id===note.id&&noteOpen){changeTab('Notes');return;}if(dirty&&!window.confirm('Discard unsaved note changes?'))return;dictation.cancel();if(!id){loadEditor(blankNote);return;}void action(async()=>{const n=await req('/notes/'+id);loadEditor(n);setTab('Notes');setRightTab('Notes');});}
  function saveNote(){
    if(!note.title.trim()){setError('Enter a note title.');return;}
    if(note.body.length>100000){setError('Notes can contain up to 100,000 characters.');return;}
    dictation.cancel();void action(async()=>{
      const form=new FormData();form.append('title',note.title);form.append('body',note.body);
      let fileIndex=0;const manifest=(note.images||[]).map(i=>{
        if(i.file){form.append('images',i.file,i.file.name||'pasted-image');return {position:i.position,fileIndex:fileIndex++};}
        return {position:i.position,id:i.id};
      });
      form.append('image_manifest',JSON.stringify(manifest));
      const n=await req('/notes'+(note.id?'/'+note.id:''),{method:note.id?'PATCH':'POST',body:form});
      loadEditor(n);setNotice('Note saved');await refreshNotes();
    });
  }
  async function copyNote(){try{await navigator.clipboard.writeText(note.body);setNotice('Note copied');}catch{noteInput.current?.focus();noteInput.current?.select();setError('Copy is not available in this browser. Text selected; press Ctrl+C or Cmd+C.');}}
  function requestDelete(kind,target){
    if(busyRef.current||!target?.id||(kind==='message'?!target.mine:!admin))return;
    dictation.cancel();setError('');setNotice('');
    setDeleteTarget({kind,id:target.id,conversationId:selected,name:kind==='note'?(saved.title||target.title):target.name});
  }
  async function confirmDelete(){
    if(!deleteTarget||busyRef.current||(!admin&&deleteTarget.kind!=='message'))return;
    const {kind,id}=deleteTarget;
    await action(async()=>{
      if(kind==='message'){
        const conversationId=deleteTarget.conversationId;
        await req('/conversations/'+encodeURIComponent(conversationId)+'/messages/'+encodeURIComponent(id),{method:'DELETE'});
        requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;setChatLoading(false);
        if(selectedRef.current===conversationId){setMessages(prev=>prev.filter(m=>m.id!==id));if(String(id)===anchor){setAnchor('');setHistorical(false);}}
        setPinned(prev=>prev.filter(m=>String(m.message_id)!==String(id)));
        setNotice('Message deleted');
      }else if(kind==='note'){
        await req('/notes/'+encodeURIComponent(id),{method:'DELETE'});
        setNotes(prev=>prev.filter(n=>n.id!==id));
        if(note.id===id)loadEditor(blankNote);
        setNotice('Note deleted');
      }else{
        await req('/conversations/'+encodeURIComponent(id),{method:'DELETE'});
        // Discard stale list responses that started before the delete.
        listSeq.current++;
        setConversations(prev=>prev.filter(c=>c.id!==id));
        setPinned(prev=>prev.filter(r=>r.conversation_id!==id));
        if(selectedRef.current===id){
          requestEpoch.current++;messageSeq.current++;loadInFlight.current=false;
          selectedRef.current='';setSelected('');setMessages([]);setDraft('');setFiles([]);
          setMore(false);setHistorical(false);setAnchor('');setChatLoading(false);lastScroll.current='';
        }
        setTab('Chat');setRightTab('Conversations');setNotice('Conversation deleted');
      }
      // Close only on confirmed success. A rejected API request leaves the
      // original item and editor intact and displays the error in the dialog.
      setDeleteTarget(null);
      if(kind==='conversation')refreshList().catch(fail);
      else if(kind==='note')refreshNotes().catch(fail);
      else refreshList().catch(fail);
    });
  }
  const mic=(target,append)=> <button type="button" className={'di-icon di-mic '+(dictation.listening===target?'is-listening':'')} aria-label={dictation.listening===target?'Stop dictation':'Start dictation'} title={dictation.listening===target?'Stop dictation':'Start dictation'} aria-pressed={dictation.listening===target} disabled={busy||transcriptionEnabled===null||dictation.phase==='transcribing'} onClick={()=>dictation.toggle(target,append)}><Icon name="mic" size={25}/></button>;
  const pendingChatInsert=useRef(null);
  useLayoutEffect(()=>{const p=pendingChatInsert.current;if(p&&chatInput.current===p.el&&draft===p.value){p.el.focus();p.el.setSelectionRange(p.caret,p.caret);pendingChatInsert.current=null;}},[draft]);
  const draftAppend=t=>{
    const el=chatInput.current;if(!el)return;
    const prior=pendingChatInsert.current;
    const result=insertDictationAt(prior?.el===el?prior.value:el.value,prior?.el===el?prior.caret:el.selectionEnd,t,30000);
    if(!result.insert.trim()){setError('The message has reached its text limit.');return;}
    pendingChatInsert.current={...result,el};setDraft(result.value);
  };
  const noteAppend=t=>noteInput.current?.insertDictation(t);
  const openModal=(type,keepDraft=false)=>{
    setField(type==='invite'&&direct?active.recipient_email||'':'');setDialog(type);setError('');setNotice('');
    setInviteScope(active?'conversation':'all');setAccessMenu('');
    if(type==='new'){
      setCarryDraft(keepDraft);setNewVisibility('direct');
      setRecipientId((keepDraft&&(quickMode?quickRecipient:active?.recipient_id))||(recipientChoices.length===1?recipientChoices[0].id:''));
      void action(async()=>{
        const developers=await req('/eligible-developers');
        setRecipientChoices(developers);setRecipientId(old=>keepDraft&&developers.some(d=>d.id===old)?old:developers.length===1?developers[0].id:'');setRecipientsReady(true);
      });
    }
  };
  const openManage=()=>{setDialog('manage');setAccessMenu('');setAccessRows([]);void action(async()=>setAccessRows(await req('/access')));};
  const accessAction=(d,scope)=>{
    const pending=scope==='cancel';
    const message=pending?'Cancel the pending invitation to '+d.email+'?':scope==='all'?'Remove all Dev Inbox access and pending invitations for '+d.email+' from your projects?':scope==='ongoing'?'Revoke ongoing access for '+d.email+'? Separate conversation grants will remain.':'Revoke access to '+d.label+' for '+d.email+'? Ongoing access applies only to shared conversations.';
    if(!window.confirm(message))return;
    setAccessMenu('');
    void action(async()=>{
      const path=pending?'/access/invitations/'+encodeURIComponent(d.id):'/access/developers/'+encodeURIComponent(d.id)+'?'+new URLSearchParams({scope,...(scope==='conversation'?{conversation_id:d.conversation_id}:{})});
      await req(path,{method:'DELETE'});setAccessRows(await req('/access'));await refreshList();await refreshRecipients();
    });
  };
  const dictationStatus=()=>dictation.phase==='transcribing'?'Converting speech to text…':dictation.phase==='capture'?'Starting microphone…':'● Listening… '+dictation.interim;
  const submitDialog=e=>{e.preventDefault();void action(async()=>{
    if(dialog==='invite'){if(existingRecipient)return;await req(inviteScope==='all'?'/developers/invite':'/conversations/'+selected+'/invite',{method:'POST',body:{email:lockedInviteEmail||field}});setNotice('Invitation sent. Ask the developer to open the email link to activate their Dev Inbox access.');}
    else{if(!carryDraft&&(draft.trim()||files.length)&&!window.confirm('Discard the unsent message and attachments?'))return;
      if(!recipientsReady||(newVisibility==='direct'&&recipientChoices.length&&!recipientId))return;
      const c=await req('/conversations',{method:'POST',body:{name:field,visibility:newVisibility,recipient_id:newVisibility==='shared'||recipientId==='__invite_new__'?null:recipientId||null}});listSeq.current++;setConversations(prev=>[c,...prev]);setQuickMode(false);dictation.cancel();requestEpoch.current++;selectedRef.current=c.id;setSelected(c.id);setMessages([]);if(!carryDraft){setDraft('');setFiles([]);}setAnchor('');setHistorical(false);setTab('Chat');setRightTab('Conversations');await refreshList();requestAnimationFrame(()=>chatInput.current?.focus());}
    setDialog(null);
  });};
  return <section className={'di-root '+(admin?'':'di-standalone')} data-di-tab={tab}>
    <header className="di-header"><h1>Dev Inbox</h1>{!admin&&<button className="di-btn di-outline" onClick={()=>onLogout?.()}>Sign out</button>}</header>
    {error&&!dialog&&!deleteTarget&&<div role="alert" className="di-alert">{error}<button className="di-icon" onClick={()=>setError('')} aria-label="Dismiss"><Icon name="close"/></button></div>}
    {notice&&<div role="status" className="di-notice">{notice}</div>}
    <div className="di-workspace">
      <aside className="di-people" aria-label="Chats">
        <div className="di-side-heading"><h2>Chats</h2>{admin&&<button className="di-icon" disabled={busy} aria-label="Invite Dev" title="Invite Dev" onClick={()=>{openModal('invite');setInviteScope('all');setField('');}}><Icon name="plus" size={27}/></button>}</div>
        <div className="di-people-list">{people.map(person=><button type="button" className={'di-person '+(activePeerId===person.id?'is-selected':'')} key={person.id} aria-pressed={activePeerId===person.id} disabled={busy} onClick={()=>openContact(person)}>
          <ContactAvatar person={person}/><span className="di-person-details"><span className="di-person-name"><strong>{peerName(person)}</strong><PresenceDot online={online[person.id]} connectionStatus={connectionStatus}/></span><span className="di-person-email" title={person.email}>{person.email}</span></span>
        </button>)}{!people.length&&<p className="di-side-empty">{admin?(recipientsReady?'No invited developers yet.':'Loading chats…'):'No contacts yet.'}</p>}</div>
      </aside>
      <div className="di-center">
    {tab==='Chat'&&<article className="di-panel di-chat">
      <div className="di-chat-heading">
        <div className="di-chat-identity"><h2>{chatName}</h2>{peer&&<PresenceDot online={online[peer.id]} connectionStatus={connectionStatus}/>}
          {active&&!active.is_quick&&!quickMode&&<span className="di-chat-recipient">{direct?(admin?(active.recipient_email?'To: '+active.recipient_email+(active.recipient_active?'':' · Access revoked'):'No recipient yet'):'Direct conversation'):'Shared conversation'}</span>}
        </div>
      </div>
      <div className="di-thread" ref={thread}>
        {!active&&quickDraft?<div className="di-empty">{recipientsReady&&!recipientChoices.length?<>Invite a developer to start a direct message.<button className="di-btn di-outline" onClick={()=>openModal('invite')}>Invite Dev</button></>:quickRecipient?'Start the conversation with a message.':'Select a developer to start a chat.'}</div>:!active?<div className="di-empty">{loaded?(selected?'This conversation is unavailable.':!admin&&devPeer?'No direct conversation yet.':'No conversations yet.'):'Loading conversations…'}{loaded&&admin&&!conversations.length&&<><span>Create your first conversation before inviting a developer.</span><button className="di-btn di-primary" disabled={busy} onClick={()=>openModal('new')}>Create conversation</button></>}</div>:<>
          {historical&&<button className="di-history" onClick={()=>{setAnchor('');setHistorical(false);}}>Back to latest messages</button>}
          {more&&<button className="di-history" onClick={older}>Load earlier messages</button>}
          {chatLoading&&!messages.length?<p className="di-empty">Loading messages…</p>:!messages.length?<p className="di-empty">Start the conversation with a message.</p>:messages.map(m=><div key={m.id} id={'di-message-'+m.id} className={'di-message '+(String(m.id)===anchor?'di-highlight':'')}>
            <span className={'di-avatar '+(m.is_admin?'':'dark')}>{(m.sender_name||'?').charAt(0).toUpperCase()}</span>
            <div className="di-msg-content"><div className="di-meta"><strong>{m.sender_name}</strong><time dateTime={m.created_at}>{fmtTime(m.created_at)}</time>{m.pinned&&<span className="di-pinned"><Icon name="pin" size={15}/> Pinned</span>}<span className="di-message-actions">{admin&&<button className="di-icon di-pin" aria-label={m.pinned?'Unpin message':'Pin message'} title={m.pinned?'Unpin message':'Pin message'} onClick={()=>pin(m)} disabled={busy}><Icon name="pin" size={16}/></button>}{m.mine&&<button type="button" className="di-icon di-trash di-message-delete" title="Delete message" aria-label="Delete message" disabled={busy} onClick={()=>requestDelete('message',m)}><Icon name="trash" size={17}/></button>}</span></div>
              {m.body&&<p className="di-message-body">{m.body}</p>}{m.attachments?.map(f=><button key={f.id} className="di-file" onClick={()=>download(f)} title="Download shared file"><span className={'di-file-icon '+(/\.pdf$/i.test(f.name)?'pdf':'')} >{/\.pdf$/i.test(f.name)?'PDF':<Icon name="file"/>}</span><span>{f.name}<small>{fmtSize(f.size)}</small></span><Icon name="download"/></button>)}</div>
          </div>)}
        </>}
      </div>
      {admin&&active&&direct&&!canSend&&<div className="di-recipient-needed"><span>{active.recipient_email?'The assigned developer no longer has access. Invite the same developer to resume this conversation.':'Invite a developer to start this private conversation.'}</span><button className="di-btn di-outline" disabled={busy} onClick={()=>openModal('invite')}>Invite Dev</button></div>}
      {canCompose&&<div className="di-compose">
        {!!files.length&&<div className="di-previews">{files.map((f,i)=><FilePreview key={f.name+i} file={f} onRemove={()=>setFiles(v=>v.filter((_,n)=>n!==i))}/>)}</div>}
        {dictation.listening==='chat'&&<div className="di-live" role="status">{dictationStatus()}</div>}
        <div className="di-compose-row"><input type="file" ref={fileInput} multiple hidden onChange={e=>{attach(e.target.files);e.target.value='';}}/><button type="button" className="di-attach" aria-label="Attach files" title="Attach files" disabled={busy} onClick={()=>fileInput.current.click()}><Icon name="clip" size={23}/></button>
          <textarea ref={chatInput} rows={1} aria-label="Message" placeholder="Type a message..." value={draft} maxLength={30000} disabled={busy} onChange={e=>{pendingChatInsert.current=null;setDraft(e.target.value);}} onPaste={e=>{const f=Array.from(e.clipboardData.files||[]);if(f.length){attach(f);if(!e.clipboardData.getData('text/plain'))e.preventDefault();}}}/>
          {mic('chat',draftAppend)}<button className="di-btn di-primary" disabled={!canSend||busy||!!dictation.listening||(!draft.trim()&&!files.length)} onClick={send}>{busy?'Sending…':'Send'}</button></div>
      </div>}
    </article>}
    {admin&&tab==='Notes'&&<article className="di-panel di-notes">
      {noteOpen?<><div className="di-note-toolbar"><input className="di-note-name" aria-label="Note name" placeholder="Note name" maxLength={150} disabled={busy} value={note.title} onChange={e=>setNote(n=>({...n,title:e.target.value}))}/><div className="di-note-right"><button type="button" className="di-icon di-trash" aria-label="Delete note" title="Delete note" disabled={busy||!note.id} onClick={()=>requestDelete('note',note)}><Icon name="trash" size={24}/></button><button className="di-icon" title="Copy note" aria-label="Copy note" onClick={copyNote}><Icon name="copy" size={24}/></button><button className="di-btn di-primary" disabled={busy||!!dictation.listening} onClick={saveNote}>Save note</button></div></div>
      <div className="di-note-editor-shell">
        <NoteEditor key={noteRevision} ref={noteInput} note={note} disabled={busy} onChange={v=>setNote(n=>({...n,...v}))} onError={setError} loadImage={loadNoteImage}/>
        {dictation.listening==='notes'&&<div className="di-live" role="status">{dictationStatus()}</div>}
        <div className="di-note-footer"><button type="button" className="di-icon" aria-label="Type note" title="Type note" onClick={()=>noteInput.current?.focus()}><Icon name="keyboard" size={27}/></button>{mic('notes',noteAppend)}</div>
      </div></>:<p className="di-empty">Select a saved note or create a new one.</p>}
    </article>}
      </div>
      <aside className="di-right" aria-label="Conversations and notes">
        <nav className="di-side-tabs" aria-label="Dev Inbox sections">
          {tabs.filter(t=>admin||t!=='Notes').map(t=><button key={t} type="button" disabled={busy} aria-current={rightTab===t?'page':undefined} className={rightTab===t?'active':''} onClick={()=>changeTab(t)}>{t}</button>)}
        </nav>
        {rightTab==='Conversations'&&<div className="di-side-content">
          <div className="di-side-actions">
            <button className="di-icon di-conversation-search" type="button" aria-label="Search conversations" aria-expanded={searchOpen} title="Search conversations" onClick={()=>{if(searchOpen){setSearchOpen(false);setConversationQuery('');}else setSearchOpen(true);}}><Icon name="search" size={24}/></button>
            {admin&&<button className="di-btn di-primary" disabled={busy} onClick={()=>openModal('new')}>New conversation</button>}
            {searchOpen&&<label className="di-search di-thread-search"><input ref={searchInput} aria-label="Search conversations" placeholder="Search conversations..." value={conversationQuery} onChange={e=>setConversationQuery(e.target.value)} onKeyDown={e=>{if(e.key==='Escape'){setConversationQuery('');setSearchOpen(false);}}}/><button type="button" className="di-icon" aria-label="Close search" onClick={()=>{setConversationQuery('');setSearchOpen(false);}}><Icon name="close" size={17}/></button></label>}
          </div>
          <div className="di-list">{matchingConversations.map(c=><div key={c.id} className={'di-conversation '+(tab==='Chat'&&selected===c.id?'is-selected':'')}><button type="button" className="di-conversation-open" disabled={busy} onClick={()=>openThread(c.id)}><span className="di-conversation-text"><strong>{c.unread&&<span className="di-dot unread" aria-label="Unread"/>}{c.name}</strong>{c.visibility&&<small className="di-conversation-recipient">{c.visibility==='direct'?(!admin?'Direct conversation':c.recipient_email?'To: '+c.recipient_email+(c.recipient_active?'':' · Access revoked'):'No recipient yet'):'Shared conversation'}</small>}<span>{c.last_message||'No messages yet'}</span></span></button><div className="di-thread-meta"><time dateTime={c.last_at||c.created_at}>{fmtThreadTime(c.last_at||c.created_at)}</time>{admin&&<button type="button" className="di-icon di-trash di-conversation-delete" aria-label={'Delete conversation: '+c.name} title="Delete conversation" disabled={busy} onClick={()=>requestDelete('conversation',c)}><Icon name="trash" size={16}/></button>}</div></div>)}
          {!matchingConversations.length&&<p className="di-side-empty">{loaded?'No conversations found.':'Loading conversations…'}</p>}</div>
          <section className="di-pinned-updates"><h2>Pinned Updates</h2><div className="di-pinned-grid">{visiblePinned.map(r=><button type="button" className="di-result" key={r.message_id} onClick={()=>openThread(r.conversation_id,r.message_id)} disabled={busy}><Icon name="pin" size={21}/><span className="di-result-text"><strong>{r.title||r.conversation_name}</strong><span>{r.subtitle}</span></span></button>)}{!visiblePinned.length&&<p className="di-side-empty">No pinned updates yet.</p>}{pinnedMore&&pinned.length>0&&<button className="di-history" onClick={()=>refreshPinned(pinned.at(-1).message_id).catch(fail)}>Load more pinned updates</button>}</div></section>
        </div>}
        {admin&&rightTab==='Notes'&&<div className="di-side-content"><div className="di-side-heading di-saved-heading"><h2>Saved notes</h2><button className="di-icon" aria-label="New note" title="New note" disabled={busy} onClick={newNote}><Icon name="plus" size={27}/></button></div>
          <div className="di-saved-list">{notes.map(n=><button type="button" key={n.id} className={'di-saved-note '+(note.id===n.id?'is-selected':'')} aria-pressed={note.id===n.id} disabled={busy} onClick={()=>selectNote(n.id)}>{n.title}</button>)}{!notes.length&&<p className="di-side-empty">No saved notes yet.</p>}</div>
        </div>}
      </aside>
    </div>
    {dialog==='note-name'&&<Modal title="New note" busy={false} onClose={()=>setDialog(null)}><form onSubmit={startNamedNote}><label htmlFor="di-new-note-name">Note name</label><input id="di-new-note-name" autoFocus required maxLength={150} placeholder="Enter a note name" value={field} onChange={e=>setField(e.target.value)}/><div className="di-modal-actions"><button type="button" className="di-btn di-outline" onClick={()=>setDialog(null)}>Cancel</button><button type="submit" className="di-btn di-primary" disabled={!field.trim()}>Create note</button></div></form></Modal>}
    {deleteTarget&&<Modal title={deleteTarget.kind==='message'?'Delete this message?':deleteTarget.kind==='note'?'Delete note':'Delete conversation'} busy={busy} onClose={()=>setDeleteTarget(null)}>
      <div className="di-delete-confirm">
        {deleteTarget.kind!=='message'&&<p>Delete <strong>{deleteTarget.name}</strong>?</p>}
        <p>{deleteTarget.kind==='message'?'This message will be removed for both participants.':deleteTarget.kind==='note'?'This permanently deletes the saved note and any unsaved edits.':'This permanently deletes the conversation, messages, files and invitations for everyone in this thread. Developer accounts and other conversations are not deleted.'}</p>
        {error&&<p role="alert" className="di-form-error">{error}</p>}
        <div className="di-modal-actions"><button type="button" className="di-btn di-outline" disabled={busy} autoFocus onClick={()=>setDeleteTarget(null)}>Cancel</button><button type="button" className="di-btn di-danger" disabled={busy} onClick={()=>void confirmDelete()}>{busy?'Deleting…':deleteTarget.kind==='message'?'Delete message':'Delete'}</button></div>
      </div>
    </Modal>}
    {dialog==='manage'&&<Modal key="manage" title="Manage access" busy={busy} onClose={()=>setDialog(null)}><div className="di-manage">
      {busy&&!accessRows.length?<p>Loading…</p>:!accessRows.length?<p>No active access or pending invitations.</p>:accessRows.map(d=>{
        const key=d.status+':'+d.id+':'+(d.conversation_id||d.scope);
        return <div className="di-access-row" key={key}>
          <strong>{d.email}</strong><span className={'di-access-badge '+d.status.toLowerCase()}>{d.status}</span><span className="di-access-label">{d.label}</span>
          <div className="di-access-action">{d.status==='Pending'?<button className="di-text-button" disabled={busy} onClick={()=>accessAction(d,'cancel')}>Cancel invite</button>:
          <><button className="di-access-more" aria-label={'Manage access for '+d.email+', '+d.label} aria-expanded={accessMenu===key} disabled={busy} onClick={()=>setAccessMenu(v=>v===key?'':key)}>•••</button>
          {accessMenu===key&&<div className="di-access-menu"><button disabled={busy} onClick={()=>accessAction(d,d.scope)}>{d.scope==='ongoing'?'Revoke ongoing access':'Revoke conversation access'}</button><button className="di-trash" disabled={busy} onClick={()=>accessAction(d,'all')}>Remove all access</button></div>}</>}
          </div>
        </div>;
      })}
      {error&&<p className="di-form-error" role="alert">{error}</p>}
      <div className="di-modal-actions di-access-back"><button className="di-btn di-outline" disabled={busy} onClick={()=>{setDialog('invite');setAccessMenu('');setError('');}}>Back</button></div></div></Modal>}
    {(dialog==='invite'||dialog==='new')&&<Modal key={dialog} title={dialog==='invite'?'Invite Dev':'New conversation'} busy={busy} onClose={()=>setDialog(null)}><form onSubmit={submitDialog}>
      {dialog==='invite'?<><p>Choose what the developer can access.</p><fieldset className="di-invite-scope" aria-label="Access"><label><input type="radio" name="invite-scope" value="conversation" checked={inviteScope==='conversation'} disabled={!active||busy} onChange={()=>{setInviteScope('conversation');if(direct&&active.recipient_email)setField(active.recipient_email);}}/><span><strong>This conversation</strong><small>{active?.name||'Select a conversation first'}</small></span></label><label><input type="radio" name="invite-scope" value="all" checked={inviteScope==='all'} disabled={busy} onChange={()=>setInviteScope('all')}/><span><strong>All shared Dev Inbox projects</strong><small>Existing and future shared conversations</small></span></label></fieldset><label htmlFor="di-modal-field">Email address</label><input id="di-modal-field" autoFocus required type="email" placeholder="name@company.com" maxLength={254} value={lockedInviteEmail||field} onChange={e=>setField(e.target.value)} readOnly={!!lockedInviteEmail} disabled={busy}/>{existingRecipient&&<small>This developer already has access to this conversation.</small>}</>:<><label htmlFor="di-modal-field">Conversation name</label><input id="di-modal-field" autoFocus required maxLength={150} placeholder="Landing Page Updates" value={field} onChange={e=>setField(e.target.value)} disabled={busy}/>
      {(draft.trim()||files.length>0)&&<label className="di-carry-draft"><input type="checkbox" checked={carryDraft} disabled={busy} onChange={e=>setCarryDraft(e.target.checked)}/> Keep the unsent message and attachments in this new conversation</label>}
      <fieldset className="di-invite-scope" aria-label="Conversation type"><label><input type="radio" name="new-visibility" checked={newVisibility==='direct'} onChange={()=>setNewVisibility('direct')} disabled={busy}/><span><strong>Direct conversation</strong><small>Only you and the selected developer</small></span></label><label><input type="radio" name="new-visibility" checked={newVisibility==='shared'} onChange={()=>setNewVisibility('shared')} disabled={busy}/><span><strong>Shared conversation</strong><small>All developers granted shared access</small></span></label></fieldset>
      {newVisibility==='direct'&&<><label htmlFor="di-recipient">Developer</label>
      {!recipientsReady?<p className="di-recipient-help">{busy?'Loading invited developers…':'Could not load developers. Close and reopen this dialog.'}</p>:recipientChoices.length?<><select id="di-recipient" aria-label="Developer" required disabled={busy} value={recipientId} onChange={e=>setRecipientId(e.target.value)}>
        <option value="" disabled>Select a developer</option>{recipientChoices.map(d=><option key={d.id} value={d.id}>{d.email}</option>)}<option value="__invite_new__">Invite a new developer</option>
      </select><small>{recipientId==='__invite_new__'?'Create a private conversation, then invite its recipient.':'Only you and the selected developer can access this conversation.'}</small></>:<p className="di-recipient-help">No eligible developer yet. Create a private conversation, then use Invite Dev to invite its recipient.</p>}</>}</>}
      {error&&<p className="di-form-error" role="alert">{error}</p>}<div className={"di-modal-actions "+(dialog==="invite"?"di-invite-actions":"")}>{dialog==="invite"&&<button type="button" className="di-text-button di-manage-link" disabled={busy} onClick={openManage}>Manage access</button>}<button type="button" className="di-btn di-outline" disabled={busy} onClick={()=>setDialog(null)}>Cancel</button><button className="di-btn di-primary" disabled={busy||!field.trim()||(dialog==="invite"&&(existingRecipient||(inviteScope==="conversation"&&!active)))||(dialog==="new"&&(!recipientsReady||(newVisibility==='direct'&&recipientChoices.length>0&&!recipientId)))} type="submit">{busy?'Please wait…':dialog==='invite'?'Send invitation':'Create conversation'}</button></div></form></Modal>}
  </section>;
}

export function AdminDevInbox() {
  const {user}=useAuth();
  const adminId=user?.id;
  // Unmount all inbox state (including unsaved notes, chat drafts and files)
  // synchronously when a different CRM user signs in.
  return <AdminInboxSession key={adminId||'signed-out'} adminId={adminId}/>;
}

function AdminInboxSession({adminId}) {
  const [actor,setActor]=useState(null),[error,setError]=useState('');
  const accessLost=useCallback(message=>{setActor(null);setError(message||'Admin access was lost. Sign in again.');},[]);
  useEffect(()=>{
    if(!adminId)return;
    const controller=new AbortController();
    inboxRequest('admin','/me',{signal:controller.signal,expectedAdminId:adminId}).then(a=>{
      if(controller.signal.aborted)return;
      if(a.kind!=='admin'||a.id!==adminId){setError('Admin session does not match the signed-in account. Sign in again.');return;}
      setActor(a);
    }).catch(e=>{if(!controller.signal.aborted)setError(e.message);});
    return()=>controller.abort();
  },[adminId]);
  if(!actor)return <section className="di-root"><header className="di-header"><h1>Dev Inbox</h1></header><div className="di-panel" role="status">{error||(!adminId?'Sign in with an Admin account.':'Checking Admin access…')}</div></section>;
  return <Inbox key={actor.id} mode="admin" actor={actor} onAccessLost={accessLost}/>;
}

// Capture and remove bearer invitation fragment before trackers or navigation can read it.
let inviteToken='';
if(typeof window!=='undefined'&&/^\/dev-inbox\/?$/.test(window.location.pathname)){
  inviteToken=new URLSearchParams(window.location.hash.slice(1)).get('invite')||'';
  if(inviteToken)window.history.replaceState(null,'',window.location.pathname+window.location.search);
}
export function DeveloperDevInbox(){
  const [actor,setActor]=useState(null),[checking,setChecking]=useState(!!getDevToken()&&!inviteToken),[token,setToken]=useState(inviteToken),[email,setEmail]=useState(''),[password,setPassword]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[initial,setInitial]=useState(new URLSearchParams(window.location.search).get('conversation')||'');
  const submitting=useRef(false);
  const signout=useCallback(async(remote=true)=>{if(remote)try{await inboxRequest('dev','/logout',{method:'POST'});}catch{}setDevToken(null);setActor(null);setInitial('');},[]);
  useEffect(()=>{
    // Standalone route bypasses the CRM PageViewTracker, including its SEO
    // effect. Apply private robots metadata here without enabling tracking.
    applyHead('/dev-inbox');
    document.title='Dev Inbox | Cortexa Agentic CRM';
  },[]);
  useEffect(()=>{
    let alive=true;
    if(!getDevToken()||token){setChecking(false);return;}
    inboxRequest('dev','/me').then(a=>{if(alive){if(a.kind!=='dev')throw Error('Developer session required');setActor(a);}})
      .catch(()=>{if(alive)setDevToken(null);}).finally(()=>{if(alive)setChecking(false);});
    return()=>{alive=false;};
  },[]);
  const login=async e=>{
    e.preventDefault();if(submitting.current)return;
    submitting.current=true;setBusy(true);setError('');
    const accepting=!!token;
    let authenticated=false;
    try{
      const result=await inboxRequest('public',accepting?'/auth/accept':'/auth/login',{method:'POST',body:{email:email.trim(),password,...(accepting?{token}:{})}});
      // A successful accept consumes the invite on the server. Switch to sign-in
      // before /me so a transient /me failure never prompts a replay of the link.
      authenticated=true;setToken('');inviteToken='';setPassword('');
      setInitial(result.conversation_id||initial);setDevToken(result.token);
      const a=await inboxRequest('dev','/me');
      if(a.kind!=='dev')throw Error('Developer session required');
      setActor(a);
    }catch(e){
      if(authenticated){
        setDevToken(null);
        setError(accepting?'Invitation accepted. The session could not be opened. Sign in with your Dev Inbox email and password.':'Signed in, but the session could not be opened. Please sign in again.');
      }else{
        setError(e.status===401&&!accepting?'Invalid email or password. Use the invited email and your Dev Inbox password.':e.message||'Unable to sign in. Please try again.');
      }
    }finally{submitting.current=false;setBusy(false);}
  };
  if(actor)return <Inbox key={actor.id} mode="dev" actor={actor} onLogout={signout} initialConversation={initial}/>;
  return <main className="di-root di-login">
    <section className="di-panel di-login-card">
      <h1>Dev Inbox</h1>
      <h2>{token?'Accept invitation':'Developer sign in'}</h2>
      {checking?<p>Checking session…</p>:<>
        <p className="di-login-help">{token?'Enter the email address that received this invitation. First-time developers create a password of at least 12 characters (maximum 72 bytes). Existing developers enter their current Dev Inbox password.':'Dev Inbox is invitation-only. Use your invited email and the password you created when accepting your invitation. A regular CRM account is not automatically a Dev Inbox account.'}</p>
        <form onSubmit={login}>
          <label>Email address<input type="email" autoComplete="email" required maxLength={254} disabled={busy} value={email} onChange={e=>setEmail(e.target.value)}/></label>
          <label>Password<input type="password" autoComplete={token?'new-password':'current-password'} required disabled={busy} value={password} onChange={e=>setPassword(e.target.value)}/></label>
          {error&&<p role="alert" className="di-form-error">{error}</p>}
          <button type="submit" className="di-btn di-primary" disabled={busy}>{busy?'Please wait…':token?'Accept invitation':'Sign in'}</button>
        </form>
        {!token&&<p className="di-login-help">First time here? Ask an Admin to send you an Invite Dev email and open the link to activate your access.</p>}
        {token&&<p className="di-login-help">If your link expired, ask your Admin for a new invitation. If the page was refreshed before you accepted, reopen the original link from your email.</p>}
        <a className="di-crm-signin" href="/sign-in">Admin? Sign in to CRM</a>
      </>}
    </section>
  </main>;
}
