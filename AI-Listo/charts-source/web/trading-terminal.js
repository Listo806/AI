'use strict';
(()=>{
 if(window.ChartEmbed)return;
 const $=id=>document.getElementById(id),make=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
 const anchor=$('chartFullscreenButton')||$('viewChartsButton');if(!anchor)return;
 const toggle=make('button','view-charts-button','▤ Terminal');toggle.id='terminalToggle';toggle.type='button';toggle.setAttribute('aria-controls','tradingTerminal');anchor.after(toggle);
 const terminal=make('section','trading-terminal');terminal.id='tradingTerminal';terminal.setAttribute('aria-label','Trading terminal');terminal.hidden=true;
 const divider=make('div','terminal-divider');divider.tabIndex=0;divider.setAttribute('role','separator');divider.setAttribute('aria-orientation','horizontal');divider.setAttribute('aria-label','Resize trading terminal');divider.title='Drag to resize. Arrow Up or Down adjusts height.';divider.append(make('span','','═'));
 const header=make('div','terminal-header'),collapse=make('button','terminal-collapse','▾');collapse.type='button';collapse.title='Close Terminal';collapse.setAttribute('aria-label','Close Terminal');header.append(collapse);
 const tabs=make('div','terminal-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Terminal views');const buttons=new Map();
 const badge=make('span','terminal-demo-badge','DEMO PREVIEW · SAMPLE DATA');badge.title='No broker connected. These are sample orders only.';
 header.append(tabs,badge);
 const viewport=make('div','terminal-table-wrap');viewport.id='terminalTable';viewport.setAttribute('role','tabpanel');viewport.tabIndex=0;
 const table=make('table','terminal-table');viewport.append(table);
 const summary=make('div','terminal-account-summary');summary.setAttribute('aria-label','Sample account summary');
 const notice=make('div','terminal-notice');notice.setAttribute('role','status');notice.textContent='Sample orders only — MetaTrader is not connected.';
 terminal.append(divider,header,viewport,notice);document.querySelector('article').append(terminal);
 let opened=false,active='positions',height=275;try{const n=Number(localStorage.getItem('cortexa-terminal-height'));if(n>=150&&n<=1000)height=n;}catch{}
 function bounds(){const article=document.querySelector('article'),controls=$('chartIndicatorControls'),top=controls.getBoundingClientRect().bottom,room=article.getBoundingClientRect().bottom-top;return {min:Math.min(150,Math.max(100,room-100)),max:Math.max(150,room-125)};}
 function size(value){const {min,max}=bounds();const current=Math.max(min,Math.min(max,value));terminal.style.height=current+'px';divider.setAttribute('aria-valuemin',String(Math.round(min)));divider.setAttribute('aria-valuemax',String(Math.round(max)));divider.setAttribute('aria-valuenow',String(Math.round(current)));return current;}
 function setOpen(value){opened=value;terminal.hidden=!value;toggle.textContent='▤ Terminal';toggle.title=value?'Close Terminal':'Open Terminal';toggle.setAttribute('aria-expanded',String(value));toggle.setAttribute('aria-pressed',String(value));toggle.classList.toggle('active',value);document.body.classList.toggle('terminal-open',value);if(value){size(height);render();}else if(cleanup){cleanup();cleanup=null;}window.dispatchEvent(new Event('resize'));}
 toggle.onclick=()=>setOpen(!opened);collapse.onclick=()=>setOpen(false);toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-pressed','false');
 const panel=make('div','cx-demo-panel');viewport.replaceChildren(panel);badge.textContent='SIMULATED';notice.textContent='Server-backed simulated trading';
 let cleanup=null;const tradePanel=panel,reportPanel=make('div','cx-demo-panel');viewport.append(reportPanel);reportPanel.hidden=true;
 for(const [id,label] of [['positions','Trade'],['history','History / Reports']]){const b=make('button','',label);b.type='button';b.setAttribute('role','tab');b.onclick=()=>{active=id;render();};tabs.append(b);buttons.set(id,b);}
 function render(){if(cleanup){cleanup();cleanup=null;}for(const [id,b] of buttons)b.setAttribute('aria-selected',String(id===active));tradePanel.hidden=active!=='positions';reportPanel.hidden=active!=='history';if(active==='positions')window.CortexaDemoAccount.mount(tradePanel);else cleanup=window.CortexaDesktopReport.mount(reportPanel);}
 let drag=null;
 function saveHeight(){try{localStorage.setItem('cortexa-terminal-height',String(Math.round(height)));}catch{}}
 divider.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();drag={y:e.clientY,height:terminal.getBoundingClientRect().height};divider.setPointerCapture(e.pointerId);document.body.classList.add('terminal-resizing');};
 divider.onpointermove=e=>{if(drag)height=size(drag.height+drag.y-e.clientY);};
 const stop=()=>{if(!drag)return;drag=null;document.body.classList.remove('terminal-resizing');saveHeight();window.dispatchEvent(new Event('resize'));};divider.onpointerup=stop;divider.onpointercancel=stop;divider.onlostpointercapture=stop;
 divider.onkeydown=e=>{if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();const {min,max}=bounds();height=size(e.key==='Home'?min:e.key==='End'?max:height+(e.key==='ArrowUp'?20:-20));saveHeight();window.dispatchEvent(new Event('resize'));};
 window.addEventListener('resize',()=>{if(opened)size(height);});
})();
