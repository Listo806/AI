'use strict';
(function(root){
 const day=(value,zone)=>{const d=new Date(value);if(!value||!Number.isFinite(d.getTime()))return '';const p=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(d);return ['year','month','day'].map(k=>p.find(x=>x.type===k).value).join('-');};
 function report(data,from='',to='',symbol=''){
  const zone=data.timezone||'UTC';if(from&&to&&from>to)throw new Error('Start date must precede end date');
  const match=(r,t)=>{const d=day(t,zone);return !!d&&(!from||d>=from)&&(!to||d<=to)&&(!symbol||r.symbol===symbol);};
  const deals=data.deals.filter(r=>match(r,r.time)),positions=data.positions.filter(r=>match(r,r.closedAt)),orders=data.orders.filter(r=>match(r,r.time)),cash=data.cash.filter(r=>match(r,r.time));
  const sum=k=>deals.every(r=>Number.isFinite(r[k]))?deals.reduce((a,r)=>a+r[k],0):null;
  const gross=sum('gross'),commission=sum('commission'),swap=sum('swap');return {deals,positions,orders,cash,gross,commission,swap,net:[gross,commission,swap].every(Number.isFinite)?gross+commission+swap:null};
 }
 if(typeof module!=='undefined'){module.exports={report,day};return;}
 root.CortexaDesktopReport={mount(panel){
  const el=(tag,text)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;};
  let data=null,seq=0,active=true;const controls=el('div'),status=el('p'),body=el('div');controls.className='cx-demo-line';status.setAttribute('role','status');
  const field=(name,input)=>{const l=el('label',name+' ');l.append(input);controls.append(l);return input;};
  const from=field('From',el('input')),to=field('To',el('input'));from.type=to.type='date';const symbol=field('Symbol',el('select')),view=field('View',el('select'));for(const v of ['Deals','Positions','Orders','Cash']){const o=el('option',v);view.append(o);}const reload=el('button','Refresh report');reload.type='button';controls.append(reload);panel.replaceChildren(controls,status,body);
  const fmt=v=>v==null?'—':typeof v==='number'?v.toLocaleString('en-US',{maximumFractionDigits:8}):String(v);
  function draw(){body.replaceChildren();if(!data)return;try{const r=report(data,from.value,to.value,symbol.value);status.textContent=data.account+' · '+data.timezone+' · '+data.currency;const summary=el('div');summary.className='cx-demo-line';for(const [k,v] of [['Realized gross',r.gross],['Commission',r.commission],['Swap',r.swap],['Net trading P/L',r.net]])summary.append(el('span',k+': '+fmt(v)));body.append(summary);const columns={Deals:['time','symbol','side','direction','lots','price','gross','commission','swap'],Positions:['closedAt','symbol','side','lots','entry','exit','gross','commission','swap'],Orders:['time','symbol','side','type','status','requested','filled','price'],Cash:['time','type','amount']}[view.value];const rows=r[view.value.toLowerCase()];const table=el('table');table.className='terminal-table';const head=el('thead'),tr=el('tr');for(const k of columns)tr.append(el('th',k));head.append(tr);table.append(head);const tbody=el('tbody');for(const row of rows.slice().reverse().slice(0,500)){const tr=el('tr');for(const k of columns)tr.append(el('td',fmt(row[k])));tbody.append(tr);}table.append(tbody);body.append(el('p',rows.length?`Showing ${Math.min(500,rows.length)} of ${rows.length} records · timestamps in source ISO format`:'No records for this filter.'),table);}catch(e){status.textContent=e.message;}}
  async function load(){const token=++seq;data=null;body.replaceChildren();status.textContent='Loading server history…';try{const next=await root.CortexaDemoAccount.history();if(!active||token!==seq)return;data=next;symbol.replaceChildren(el('option','All symbols'));symbol.options[0].value='';for(const s of [...new Set([...data.deals,...data.orders,...data.positions].map(r=>r.symbol).filter(Boolean))].sort()){const o=el('option',s);o.value=s;symbol.append(o);}draw();}catch(e){if(active&&token===seq)status.textContent=e.message;}}
  for(const n of [from,to,symbol,view])n.onchange=draw;reload.onclick=load;load();return ()=>{active=false;seq++;};
 }};
})(typeof window==='undefined'?null:window);
