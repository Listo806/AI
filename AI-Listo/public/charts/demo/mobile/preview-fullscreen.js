'use strict';
// Only the public preview; never registers a service worker or opens another app.
(()=>{
 const root=document.documentElement;
 const active=()=>Boolean(document.fullscreenElement||document.webkitFullscreenElement);
 const available=()=>Boolean((document.fullscreenEnabled&&root.requestFullscreen)||(document.webkitFullscreenEnabled&&root.webkitRequestFullscreen));
 async function toggle(){
  try{
   if(active()){
    const exit=document.exitFullscreen||document.webkitExitFullscreen;
    if(exit)await exit.call(document);
   }else if(available()){
    const enter=root.requestFullscreen||root.webkitRequestFullscreen;
    await enter.call(root);
   }
  }catch{
   window.alert('Full screen is unavailable in this browser. You can continue using the interactive demo normally.');
  }
 }
 window.PreviewFullscreen={active,available,toggle};
 function mount(){
  if(window.parent!==window||!available())return;
  const b=document.createElement('button');b.type='button';b.className='preview-fullscreen-control';
  const sync=()=>{b.textContent=active()?'Exit fullscreen':'Enter fullscreen';b.setAttribute('aria-label',b.textContent);};
  b.addEventListener('click',toggle);for(const event of ['fullscreenchange','webkitfullscreenchange'])document.addEventListener(event,sync);
  sync();document.body.append(b);
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',mount,{once:true});else if(document.body)mount();
})();
