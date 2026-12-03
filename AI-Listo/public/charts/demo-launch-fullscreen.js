'use strict';
(()=>{
 const mobile=()=>matchMedia('(max-width: 760px)').matches||(navigator.maxTouchPoints>0&&screen.width<=760);
 let shell=null, previous=null, trigger=null;
 const active=()=>document.fullscreenElement||document.webkitFullscreenElement;
 const enterMethod=el=>document.fullscreenEnabled!==false&&el.requestFullscreen||document.webkitFullscreenEnabled!==false&&el.webkitRequestFullscreen;
 const exitMethod=()=>document.exitFullscreen||document.webkitExitFullscreen;
 function sync(){if(!shell)return;const b=shell.querySelector('[data-fullscreen]');b.hidden=!active()&&!enterMethod(shell);b.textContent=active()?'Exit fullscreen':'Enter fullscreen';}
 function request(){if(!shell)return;try{const method=enterMethod(shell);if(method)Promise.resolve(method.call(shell)).catch(sync);}catch{}sync();}
 function close(){if(!shell)return;const old=shell;shell=null;if(active()===old){try{Promise.resolve(exitMethod()?.call(document)).catch(()=>{});}catch{}}old.remove();document.documentElement.style.overflow=previous.html;document.body.style.overflow=previous.body;trigger?.focus();}
 function open(link,url){if(shell)return;trigger=link;previous={html:document.documentElement.style.overflow,body:document.body.style.overflow};shell=document.createElement('section');shell.className='cx-public-demo-shell';shell.setAttribute('aria-label','Interactive demo');shell.innerHTML='<div class="cx-public-demo-controls"><button type="button" data-fullscreen>Enter fullscreen</button><button type="button" data-close aria-label="Close interactive demo">×</button></div><iframe title="Cortexa Charts interactive demo" allow="fullscreen" allowfullscreen></iframe>';const frame=shell.querySelector('iframe');frame.src='/charts/demo/mobile/'+url.search+url.hash;document.body.append(shell);document.documentElement.style.overflow='hidden';document.body.style.overflow='hidden';shell.querySelector('[data-close]').onclick=close;shell.querySelector('[data-fullscreen]').onclick=()=>{if(active()){try{Promise.resolve(exitMethod()?.call(document)).catch(sync);}catch{}}else request();};request();}
 document.addEventListener('click',e=>{const a=e.target.closest?.('a[href]');if(!a||e.defaultPrevented||e.button!==0||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||!mobile())return;const url=new URL(a.href,location.href);if(url.origin!==location.origin||!/^\/charts\/demo\/?$/.test(url.pathname)||url.searchParams.has('embed'))return;e.preventDefault();open(a,url);});
 for(const name of ['fullscreenchange','webkitfullscreenchange','fullscreenerror','webkitfullscreenerror'])document.addEventListener(name,sync);
})();
