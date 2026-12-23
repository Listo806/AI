import React,{forwardRef,useEffect,useImperativeHandle,useRef} from 'react';

export const MAX_NOTE_TEXT=100000;
const MAX_IMAGE=8*1024*1024, MAX_TOTAL=24*1024*1024;
const allowed=/^image\/(png|jpeg|gif|webp)$/;
// Preserve every existing character (including a selected range). Only the
// inserted transcript is bounded; callers must not replace the selection.
export function insertDictationAt(value,position,text,max=MAX_NOTE_TEXT){
  const at=Math.max(0,Math.min(value.length,position??value.length));
  const prefix=value.slice(0,at),suffix=value.slice(at);
  const insert=((prefix&&!/\s$/.test(prefix)?' ':'')+text.trim()+(suffix&&!/^\s/.test(suffix)?' ':'')).slice(0,Math.max(0,max-value.length));
  return {value:prefix+insert+suffix,caret:at+insert.length,insert};
}

// Only text and explicitly constructed raster-image nodes are persisted.
// No arbitrary HTML, URL, inline style or event handler is accepted from paste.
function serialize(root,records){
  let body='';const images=[];
  function walk(node){
    if(node.nodeType===3){body+=node.data;return;}
    if(node.nodeType!==1)return;
    const key=node.dataset?.noteImage;
    if(key){const image=records.get(key);if(image)images.push({...image,position:body.length});return;}
    if(node.tagName==='BR'){body+='\n';return;}
    const block=/^(DIV|P|LI)$/.test(node.tagName);
    if(block&&node.previousSibling&&!body.endsWith('\n'))body+='\n';
    if(block&&node.childNodes.length===1&&node.firstChild?.nodeName==='BR')return;
    for(const child of node.childNodes)walk(child);
  }
  if(root.childNodes.length===1&&root.firstChild?.nodeName==='BR')return {body:'',images:[]};
  for(const child of root.childNodes)walk(child);
  return {body,images};
}
const NoteEditor=forwardRef(function NoteEditor({note,disabled,onChange,onError,loadImage},ref){
  const el=useRef(null), savedRange=useRef(null), records=useRef(new Map()),urls=useRef(new Map()),alive=useRef(false),nextLocal=useRef(0);
  const callbacks=useRef({onChange,onError,loadImage});callbacks.current={onChange,onError,loadImage};
  function inside(r){return !!r&&el.current?.contains(r.startContainer)&&el.current?.contains(r.endContainer);}
  function range(){
    const s=window.getSelection();
    if(s?.rangeCount&&inside(s.getRangeAt(0)))return s.getRangeAt(0).cloneRange();
    if(inside(savedRange.current))return savedRange.current.cloneRange();
    const r=document.createRange();r.selectNodeContents(el.current);r.collapse(false);return r;
  }
  function remember(r){savedRange.current=r.cloneRange();const s=window.getSelection();s.removeAllRanges();s.addRange(r);}
  function sync(){
    if(!el.current)return;
    const result=serialize(el.current,records.current),kept=new Set(result.images.map(i=>i.id));
    for(const id of records.current.keys())if(!kept.has(id)){records.current.delete(id);const url=urls.current.get(id);if(url)URL.revokeObjectURL(url);urls.current.delete(id);}
    callbacks.current.onChange(result);
  }
  function imageNode(image){
    records.current.set(image.id,image);
    const wrap=document.createElement('span');wrap.className='di-note-image';wrap.dataset.noteImage=image.id;wrap.contentEditable='false';
    const img=document.createElement('img');img.alt='Pasted note image';img.draggable=false;
    const remove=document.createElement('button');remove.type='button';remove.className='di-note-image-remove';remove.textContent='×';remove.title='Remove image';remove.setAttribute('aria-label','Remove image');
    remove.addEventListener('mousedown',e=>e.preventDefault());
    remove.addEventListener('click',()=>{if(el.current?.getAttribute('contenteditable')==='false')return;wrap.remove();sync();});
    wrap.append(img,remove);
    const instance=records.current;
    function preview(blob){
      if(!alive.current||records.current!==instance||!instance.has(image.id))return;
      const u=URL.createObjectURL(blob);urls.current.set(image.id,u);img.src=u;
    }
    if(image.file)preview(image.file);
    else callbacks.current.loadImage(image.id).then(blob=>preview(new Blob([blob],{type:image.mime}))).catch(()=>{if(alive.current&&records.current===instance&&instance.has(image.id)){img.alt='Image could not be loaded';callbacks.current.onError('Could not load a saved note image.');}});
    return wrap;
  }
  useEffect(()=>{
    alive.current=true;records.current=new Map();urls.current=new Map();
    const root=el.current;root.replaceChildren();let offset=0;
    for(const image of note.images||[]){
      const at=Math.min(note.body.length,Math.max(offset,image.position));
      root.append(document.createTextNode(note.body.slice(offset,at)),imageNode(image));offset=at;
    }
    root.append(document.createTextNode(note.body.slice(offset)));
    const changed=()=>{const s=window.getSelection();if(s?.rangeCount&&inside(s.getRangeAt(0)))savedRange.current=s.getRangeAt(0).cloneRange();};
    document.addEventListener('selectionchange',changed);
    return()=>{alive.current=false;document.removeEventListener('selectionchange',changed);for(const u of urls.current.values())URL.revokeObjectURL(u);urls.current.clear();records.current.clear();savedRange.current=null;};
    // Parent remounts on opening/new/saving notes. Input does not replace DOM.
  },[]);
  function insert(nodes,replace=true){
    const r=range();if(replace)r.deleteContents();else r.collapse(false);
    const frag=document.createDocumentFragment();for(const n of nodes)frag.append(n);
    const last=frag.lastChild;if(!last)return;
    r.insertNode(frag);r.setStartAfter(last);r.collapse(true);el.current.focus();remember(r);sync();
  }
  useImperativeHandle(ref,()=>({
    focus(){el.current.focus();remember(range());},
    select(){el.current.focus();const r=document.createRange();r.selectNodeContents(el.current);remember(r);},
    insertDictation(text){
      if(disabled)return;
      const r=range();r.collapse(false);
      const before=document.createRange();before.selectNodeContents(el.current);before.setEnd(r.startContainer,r.startOffset);
      const frag=before.cloneContents(),holder=document.createElement('div');holder.append(frag);
      const pos=serialize(holder,records.current).body.length;
      const value=serialize(el.current,records.current).body;
      const {insert:added}=insertDictationAt(value,pos,text);
      if(!added.trim()){callbacks.current.onError('The note has reached its text limit.');return;}
      remember(r);insert([document.createTextNode(added)],false);
    }
  }));
  function paste(e){
    e.preventDefault();if(disabled)return;
    const clipboard=e.clipboardData;
    const items=Array.from(clipboard?.items||[]).filter(i=>i.kind==='file').map(i=>i.getAsFile()).filter(Boolean);
    const files=items.length?items:Array.from(clipboard?.files||[]);
    if(files.length){
      const current=serialize(el.current,records.current).images;
      if(files.some(f=>!allowed.test(f.type)||!f.size||f.size>MAX_IMAGE)||current.length+files.length>5||[...current,...files].reduce((n,f)=>n+f.size,0)>MAX_TOTAL){
        callbacks.current.onError('Paste up to 5 PNG, JPEG, GIF or WebP images (8 MB each, 24 MB total).');return;
      }
      const nodes=files.map(file=>imageNode({id:'local-'+(globalThis.crypto?.randomUUID?.()||Date.now()+'-'+Math.random()+'-'+(++nextLocal.current)),file,mime:file.type,size:file.size}));
      insert(nodes);return;
    }
    const text=clipboard?.getData('text/plain')||'';
    if(text)insert([document.createTextNode(text)]);
  }
  return <div ref={el} className="di-note-body di-rich-note" role="textbox" aria-label="Note text" aria-multiline="true" aria-disabled={disabled} contentEditable={!disabled} suppressContentEditableWarning data-placeholder="Type or paste your note..." onInput={sync} onPaste={paste} onDrop={e=>e.preventDefault()} onDragOver={e=>e.preventDefault()}/>;
});
export default NoteEditor;
