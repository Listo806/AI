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
})();
