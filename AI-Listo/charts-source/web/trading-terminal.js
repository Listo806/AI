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
 header.append(tabs);
 const viewport=make('div','terminal-table-wrap');viewport.id='terminalTable';viewport.setAttribute('role','tabpanel');viewport.tabIndex=0;
 const table=make('table','terminal-table');viewport.append(table);
 const summary=make('div','terminal-account-summary');summary.setAttribute('aria-label','Account summary');
 const notice=make('div','terminal-notice');notice.setAttribute('role','status');notice.hidden=true;
 terminal.append(divider,header,viewport,notice);document.querySelector('article').append(terminal);
 let opened=false,active='positions',height=275;try{const n=Number(localStorage.getItem('cortexa-terminal-height'));if(n>=150&&n<=1000)height=n;}catch{}
 // No connected account: monetary values are unavailable.
 const positions=[],pending=[],history=[];let balance=null,accountMetrics=null,accountId=null;const closing=new Set();let closeError="";
 const numeric=v=>v==null||v===""||!Number.isFinite(Number(v))?null:Number(v);
 const tickets=new Map();let nextTicket=100001;try{const saved=JSON.parse(localStorage.getItem("cx-terminal-tickets-v1")||"[]");for(const [id,n] of saved){if(typeof id==="string"&&Number.isSafeInteger(n)&&n>=100001&&![...tickets.values()].includes(n)){tickets.set(id,n);nextTicket=Math.max(nextTicket,n+1);}}}catch{}
 function ticket(id){if(!tickets.has(id)){tickets.set(id,nextTicket++);try{localStorage.setItem("cx-terminal-tickets-v1",JSON.stringify([...tickets]));}catch{}}return "#"+tickets.get(id);}
 const cash=v=>v===null?"—":(accountMetrics?.currency==="USD"?"$":accountMetrics?.currency?accountMetrics.currency+" ":"")+money(v);
 const money=n=>typeof n==='number'&&Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2}):'—';const net=r=>r.profit+r.commission+r.swap;
 const priceText=v=>money(numeric(v));
 const signedMoney=v=>v==null?'—':(v>0?'+':'')+money(v);
 const timeText=v=>{const d=new Date(v);return Number.isFinite(d.getTime())?d.toISOString().slice(0,19).replace(/-/g,'.').replace('T',' '):'—';};
 function bounds(){const article=document.querySelector('article'),controls=$('chartIndicatorControls'),top=controls.getBoundingClientRect().bottom,room=article.getBoundingClientRect().bottom-top;return {min:Math.min(150,Math.max(100,room-100)),max:Math.max(150,room-125)};}
 function size(value){const {min,max}=bounds();const desktop=matchMedia('(min-width:761px)').matches;const content=Math.ceil(table.getBoundingClientRect().height)+(notice.hidden?0:notice.scrollHeight)+2;const current=desktop?Math.max(32,Math.min(max,value,content)):Math.max(min,Math.min(max,value));terminal.style.height=current+'px';divider.setAttribute('aria-valuemin',String(Math.round(min)));divider.setAttribute('aria-valuemax',String(Math.round(max)));divider.setAttribute('aria-valuenow',String(Math.round(current)));return current;}
 function setOpen(value){opened=value;terminal.hidden=!value;toggle.textContent='▤ Terminal';toggle.title=value?'Close Terminal':'Open Terminal';toggle.setAttribute('aria-expanded',String(value));toggle.setAttribute('aria-pressed',String(value));toggle.classList.toggle('active',value);document.body.classList.toggle('terminal-open',value);if(value){size(height);refreshDemo();}window.dispatchEvent(new Event('resize'));}
 toggle.onclick=()=>setOpen(!opened);collapse.onclick=()=>setOpen(false);toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-pressed','false');
 function render(){
  for(const [key,b] of buttons){if(key==='positions')b.textContent='Positions ('+positions.length+')';b.setAttribute('aria-selected',String(key===active));b.tabIndex=key===active?0:-1;}
  viewport.setAttribute('aria-labelledby','terminal-tab-'+active);table.replaceChildren();const head=make('thead'),hr=make('tr');
  for(const label of ['Order','Time','Type','Size','Symbol','Entry Price','SL','TP','Current Price','Commission','Swap','Profit',active==='history'?'Status':'']){const th=make('th','',label);th.scope='col';hr.append(th);}head.append(hr);table.append(head);
  const body=make('tbody'),rows=active==='positions'?positions:active==='pending'?pending:history;
  for(const row of rows){const tr=make('tr');const values=[ticket(row.id),timeText(row.time),row.type.toUpperCase(),row.size.toFixed(2),row.symbol,priceText(row.entry),priceText(row.sl),priceText(row.tp),priceText(row.price),money(row.commission),money(row.swap),signedMoney(row.profit)];
   values.forEach((v,i)=>{const td=make('td',i===2?(row.type.startsWith('Buy')?'terminal-positive':'terminal-negative'):i===11?(row.profit==null?'':row.profit>=0?'terminal-positive':'terminal-negative'):'',String(v));tr.append(td);});
   const action=make('td');if(active==='history')action.textContent=row.status;else{const b=make('button','terminal-close-order','×');b.type='button';const cancel=active==='pending';b.title=(cancel?'Cancel order ':'Close demo position ')+row.id;b.setAttribute('aria-label',b.title);b.disabled=cancel||closing.size>0;b.onclick=async()=>{if(cancel||!row.demo||closing.size)return;closing.add(row.id);closeError='';render();try{if(await window.CortexaPractice.readAccount()!==row.accountId)throw Error('Account changed');await window.CortexaPractice.command({action:'close',positionId:row.id,volume:row.size});await refreshDemo();}catch(e){closeError=e.message||'Unable to close position';notice.hidden=false;notice.textContent=closeError;}finally{closing.delete(row.id);render();}};action.append(b);}tr.append(action);body.append(tr);
  }
  if(!rows.length){const tr=make('tr'),td=make('td','terminal-empty',active==='history'?'No history yet.':active==='pending'?'No pending orders.':'No open positions.');td.colSpan=13;tr.append(td);body.append(tr);}table.append(body);
  const foot=make('tfoot'),tr=make('tr'),accountCell=make('td','terminal-account-cell');accountCell.colSpan=11;accountCell.append(summary);tr.append(accountCell);const total=rows.some(r=>r.profit==null)?null:rows.reduce((n,r)=>n+r.profit,0),profitCell=make('td',total==null?'':total>=0?'terminal-positive':'terminal-negative',balance===null?'—':signedMoney(total));profitCell.setAttribute('aria-label','Combined profit or loss');tr.append(profitCell,make('td'));foot.append(tr);table.append(foot);
  summary.replaceChildren();for(const [label,value] of [['Balance',cash(balance)],['Equity',cash(accountMetrics?.equity??null)],['Margin',cash(accountMetrics?.margin??null)],['Free Margin',cash(accountMetrics?.freeMargin??null)],['Margin Level',accountMetrics?.marginLevel==null?'—':money(accountMetrics.marginLevel)+'%']]){const item=make('span');item.append(make('span','',label+' '),make('b','',value));summary.append(item);}
  if(closeError){notice.hidden=false;notice.textContent=closeError;}

 if(opened&&matchMedia('(min-width:761px)').matches)size(height);
 }
 for(const [key,label]of [['positions','Positions'],['pending','Pending Orders'],['history','History']]){const b=make('button','',label);b.id='terminal-tab-'+key;b.type='button';b.setAttribute('role','tab');b.setAttribute('aria-controls',viewport.id);b.onclick=()=>{active=key;render();};b.onkeydown=e=>{if(!['ArrowLeft','ArrowRight'].includes(e.key))return;e.preventDefault();const keys=[...buttons.keys()],index=keys.indexOf(key);active=keys[(index+(e.key==='ArrowRight'?1:2))%3];render();buttons.get(active).focus();};buttons.set(key,b);tabs.append(b);}
 window.CortexaDesktopTerminal={showPositions(){active='positions';if(!opened)setOpen(true);else{render();refreshDemo();}}};
 let refreshEpoch=0;
 async function refreshDemo(){const epoch=++refreshEpoch;try{const api=window.CortexaPractice;if(!api)return;const id=await api.readAccount();const snap=id?await api.readSnapshot(id):null;if(epoch!==refreshEpoch)return;if(accountId!==id){closeError="";accountId=id;}const fmt=v=>v==null||!Number.isFinite(Number(v))?'—':String(v);positions.splice(0,positions.length,...(snap?.positions||[]).filter(p=>p.closed_at==null&&Number(p.volume)>0).map(p=>{const v=snap.positionValues?.find(v=>v.id===p.id);return {demo:true,accountId:id,id:p.id,time:p.opened_at||'—',type:p.side==='buy'?'Buy':'Sell',size:Number(p.volume),symbol:p.symbol,entry:fmt(p.entry_price),sl:fmt(p.sl),tp:fmt(p.tp),price:fmt(v?.currentPrice),commission:null,swap:null,profit:numeric(v?.unrealizedProfit),margin:numeric(v?.usedMargin)};}));balance=numeric(snap?.balance);accountMetrics=snap?{currency:snap.account?.currency,equity:numeric(snap.equity),margin:numeric(snap.usedMargin),freeMargin:numeric(snap.freeMargin),marginLevel:numeric(snap.marginLevel)}:null;notice.hidden=!closeError;render();}catch(e){if(epoch===refreshEpoch){notice.hidden=false;notice.textContent='Demo positions unavailable: '+e.message;}}}
 window.addEventListener('cortexa-demo-invalidated',()=>{refreshEpoch++;positions.length=0;balance=null;accountMetrics=null;render();});for(const event of ['cortexa-demo-updated','cortexa-demo-selected'])window.addEventListener(event,refreshDemo);setInterval(()=>{if(opened&&!document.hidden)refreshDemo();},5000);setTimeout(refreshDemo,0);
 let drag=null;
 function saveHeight(){try{localStorage.setItem('cortexa-terminal-height',String(Math.round(height)));}catch{}}
 divider.onpointerdown=e=>{if(e.button!==0)return;e.preventDefault();drag={y:e.clientY,height:terminal.getBoundingClientRect().height};divider.setPointerCapture(e.pointerId);document.body.classList.add('terminal-resizing');};
 divider.onpointermove=e=>{if(drag)height=size(drag.height+drag.y-e.clientY);};
 const stop=()=>{if(!drag)return;drag=null;document.body.classList.remove('terminal-resizing');saveHeight();window.dispatchEvent(new Event('resize'));};divider.onpointerup=stop;divider.onpointercancel=stop;divider.onlostpointercapture=stop;
 divider.onkeydown=e=>{if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key))return;e.preventDefault();const {min,max}=bounds();height=size(e.key==='Home'?min:e.key==='End'?max:height+(e.key==='ArrowUp'?20:-20));saveHeight();window.dispatchEvent(new Event('resize'));};
 window.addEventListener('resize',()=>{if(opened)size(height);});render();
})();
