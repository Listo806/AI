'use strict';
function chartTimeframeLabel(tf){return {"1min": "M1", "5min": "M5", "15min": "M15", "30min": "M30", "1h": "H1", "2h": "H2", "4h": "H4", "1day": "D1", "1week": "W1", "1month": "MN1"}[tf]||tf;}
const $ = id => document.getElementById(id);
const markets = [{name:'USD/JPY',symbol:'USD/JPY',category:'FOREIGN EXCHANGE'},{name:'Silver',symbol:'XAG/USD',category:'PRECIOUS METAL'},{name:'GBP/JPY',symbol:'GBP/JPY',category:'FOREIGN EXCHANGE'},{name:'Gold',symbol:'XAU/USD',category:'PRECIOUS METAL'}];
try{const slots=JSON.parse(ChartStorage.getItem('market-watch-open-v2')||ChartStorage.getItem('market-watch-slots-v1')||'null');if(Array.isArray(slots)&&slots.length>=1&&slots.length<=10&&new Set(slots).size===slots.length&&slots.every(symbol=>MarketCatalog.some(m=>m.symbol===symbol))){markets.splice(0,markets.length,...slots.map(symbol=>({...MarketCatalog.find(m=>m.symbol===symbol)})));}}catch{}
if(window.ChartEmbed){markets.splice(0,markets.length,...MarketCatalog.map(m=>({...m})));}
const colors = ['#47d7ad','#99bfff','#ba91f3','#efc555','#68cbdd','#ed9cc7','#9ad881','#dcac73','#9eacf3','#e1cf8c'];
function desktopPrice(value,digits){return mobileOpeningView()?value.toFixed(digits):value.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});}
function desktopWhite(){return document.documentElement.dataset.theme==='light';}
function mobileOpeningView(){return !window.ChartEmbed && !document.documentElement.classList.contains('chart-embedded') && matchMedia('(max-width: 760px)').matches;}
function defaultCandleCount(){if(!mobileOpeningView())return 170;const width=document.getElementById('priceChart')?.getBoundingClientRect().width||window.innerWidth;return Math.max(24,Math.min(110,Math.floor((width-79)/5)));}
let selected = 0, frame = '1min', apiKey = '', count = defaultCandleCount(), offset = -Math.round(count*.05), hover = -1, requestId = 0;
if(window.ChartEmbed){selected=Math.max(0,markets.findIndex(m=>m.symbol===ChartEmbed.symbol));frame=Object.hasOwn(Heisenberg.durations,ChartEmbed.frame)?ChartEmbed.frame:'1min';}
let chartStyle='candles';try{const saved=window.ChartEmbed?ChartEmbed.style:ChartStorage.getItem('chart-style-v43');if(['candles','line','ohlc'].includes(saved))chartStyle=saved;}catch{}
function setChartStyle(style){chartStyle=style;if(!window.ChartEmbed)try{ChartStorage.setItem('chart-style-v43',style);}catch{}}
const oscView={count,offset};let hoverPane='price',crosshair=null;let mobileCrosshairEnabled=false;let mobilePinchActive=false;let mobileCrosshairPosition=null;
const cache = new Map();
const chartDurations={...Heisenberg.durations,'2h':7200000,'1week':604800000,'1month':2678400000};
try{const saved=JSON.parse(ChartStorage.getItem('market-history-biquote-v1')||'[]');for(const [k,entry] of saved){const [symbol,tf]=k.split('|');if(markets.some(m=>m.symbol===symbol)&&Object.hasOwn(Heisenberg.durations,tf)&&entry?.bars?.length&&Number.isFinite(entry.fetchedAt))cache.set(k,{...entry,bars:normalize(entry.bars)});}}catch{}
function saveHistoryBackup(k,entry){try{const entries=JSON.parse(ChartStorage.getItem('market-history-biquote-v1')||'[]').filter(([key])=>key!==k);entries.push([k,entry]);ChartStorage.setItem('market-history-biquote-v1',JSON.stringify(entries.slice(-12)));}catch{}}

const liveQuotes = new Map();
// Read-only prices for the mobile one-click strip. Trading stays disabled until
// an account is connected; the displayed bid/ask come from the live quote feed.
window.CortexaOneClickQuote = () => {
 const market = markets[selected];
 const quote = market && liveQuotes.get(market.symbol);
 if (!quote || !Number.isFinite(quote.price) || quote.price <= 0) return null;
 const bid = Number.isFinite(quote.bid) && quote.bid > 0 ? quote.bid : quote.price;
 const ask = Number.isFinite(quote.ask) && quote.ask > 0 ? quote.ask : quote.price;
 return { symbol: market.symbol, bid, ask, digits: market.category==='FOREIGN EXCHANGE'&&!market.symbol.endsWith('JPY')?5:3 };
};
function notifyOneClickQuote(){ window.dispatchEvent(new Event('cortexa-one-click-quote')); }

const verticalScales={price:{factor:1,center:null},rsi:{factor:2,center:50}};
// v112 reference: a fixed price mapping while wheel-navigating history.
let wheelFlowerBase=null, wheelFlowerSpan=null;
function clearWheelFlower(){wheelFlowerBase=null;wheelFlowerSpan=null;}
let nativeHistoryBlockedUntil=0;
const streamLastTicks=new Map();let streamDrawPending=false;let streamHasConnected=false;
let nativeLoadRunning=false;
let quoteRequestRunning = false;
let currentPriceBounds={center:0,span:1};
let config = {bbPeriod:20, bbMult:2, rsiPeriod:14, maPeriod:9, vwapAnchor:'session'};
try {const saved=JSON.parse(ChartStorage.getItem('custom-market-settings-v2')); if(saved && [saved.bbPeriod,saved.rsiPeriod,saved.maPeriod].every(n=>Number.isInteger(n)&&n>=2&&n<=200) && Number.isFinite(saved.bbMult)&&saved.bbMult>=.1&&saved.bbMult<=10 && ['month','session','history'].includes(saved.vwapAnchor)) config=saved;} catch {}

const engineConfig={...Heisenberg.defaults};
const engineInputs=[['tramaLength','TRAMA / EMA length',1,200,1],['snakeSmooth','Snake smoothing',1,100,1],['snakeWidthAtr','Snake width · ATR',.05,10,.05],['cooldownBars','Signal cooldown bars',0,500,1],['vwapDevMult','VWAP deviation',.1,10,.1],['rocLength','Momentum ROC length',1,200,1],['candlePowerMult','Candle expansion · ATR',.05,10,.05],['bullRsiThreshold','Bull RSI threshold',0,100,.5],['bearRsiThreshold','Bear RSI threshold',0,100,.5]];
try{const saved=JSON.parse(ChartStorage.getItem('heisenberg-settings'));if(saved){engineInputs.forEach(([key,,min,max,step])=>{const value=saved[key];if(Number.isFinite(value)&&value>=min&&value<=max&&(step!==1||Number.isInteger(value)))engineConfig[key]=value;});['useMTFFilter','useRsiRegimeFilter','showFullAlignment'].forEach(key=>{if(typeof saved[key]==='boolean')engineConfig[key]=saved[key];});}}catch{}
engineInputs.forEach(([key,label,min,max,step])=>{const wrapper=document.createElement('label');wrapper.className='field';wrapper.textContent=label;const input=document.createElement('input');input.id='engine-'+key;input.type='number';input.min=min;input.max=max;input.step=step;input.value=engineConfig[key];input.required=true;wrapper.append(input);$('engineFields').append(wrapper);});
[['useMTFFilter','Multi-timeframe filter'],['useRsiRegimeFilter','RSI regime filter'],['showFullAlignment','Full alignment markers']].forEach(([key,label])=>{const wrapper=document.createElement('label');wrapper.className='toggle';const input=document.createElement('input');input.id='engine-'+key;input.type='checkbox';input.checked=engineConfig[key];wrapper.append(input,document.createTextNode(label));$('engineToggles').append(wrapper);});
function readEngineSettings(){engineInputs.forEach(([key])=>engineConfig[key]=Number($('engine-'+key).value));['useMTFFilter','useRsiRegimeFilter','showFullAlignment'].forEach(key=>engineConfig[key]=$('engine-'+key).checked);try{ChartStorage.setItem('heisenberg-settings',JSON.stringify(engineConfig));}catch{}}
let engineResult=null,engineKey='',enginePending='',engineAbort=null,engineTimer=null,engineError=false,engineContext='';
function emptyEngine(n){const blank=()=>Array(n).fill(null);return {trama:blank(),vwap:blank(),atr:blank(),rsi:blank(),rsiMA:blank(),bb:{upper:blank(),middle:blank(),lower:blank()},center:blank(),upper:blank(),lower:blank(),vwapUpper:blank(),vwapLower:blank(),bias:Array(n).fill('Neutral'),signals:[],alignment:[],table:Object.fromEntries(['1min','5min','15min','30min','1h','4h'].map(tf=>[tf,'Unavailable']))};}
// The private engine accepts at most 1,000 candles per timeframe. Keep chart history intact.
const MAX_ENGINE_BARS=1000;
function engineRequestBars(values){return values.slice(-MAX_ENGINE_BARS).map(b=>({time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume??null}));}
function alignEngineResponse(value,fullLength,requestedLength){
 const offset=fullLength-requestedLength;
 if(offset<=0)return value;
 const pad=(items,fill=null)=>Array(offset).fill(fill).concat(items);
 for(const key of ['trama','vwap','atr','rsi','rsiMA','center','upper','lower','vwapUpper','vwapLower']){
  if(Array.isArray(value[key]))value[key]=pad(value[key]);
 }
 if(Array.isArray(value.bias))value.bias=pad(value.bias,'Neutral');
 if(value.bb){for(const key of ['upper','middle','lower'])if(Array.isArray(value.bb[key]))value.bb[key]=pad(value.bb[key]);}
 for(const key of ['signals','alignment'])if(Array.isArray(value[key]))value[key]=value[key].map(item=>({...item,index:item.index+offset}));
 return value;
}
function computeEngine(){
 const data=bars(),market=markets[selected].symbol;
 const frames=Object.fromEntries(['1min','5min','15min','30min','1h','4h'].map(tf=>[tf,cache.get(market+'|'+tf)?.bars||[]]));
 const context=JSON.stringify([market,frame,EngineSettings.inputs]);
 const sig=JSON.stringify([market,frame,data.length,data.at(-1)?.time,data.at(-2)?.time,data.at(-2)?.close,Math.floor(Date.now()/15000),EngineSettings.inputs,...Object.entries(frames).map(([tf,b])=>[tf,b.length,b.at(-1)?.time,b.at(-2)?.time,b.at(-2)?.close])]);
 if(engineKey===sig&&engineResult)return engineResult;
 if(enginePending!==sig){
   engineAbort?.abort();clearTimeout(engineTimer);enginePending=sig;
   if(data.length){engineTimer=setTimeout(async()=>{
     const controller=new AbortController();engineAbort=controller;
     try{const response=await fetch('/charts/app/api/engine',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',signal:controller.signal,body:JSON.stringify({frame,bars:engineRequestBars(data),frames:Object.fromEntries(Object.entries(frames).map(([tf,b])=>[tf,engineRequestBars(b)])),settings:EngineSettings.inputs})});
       if(!response.ok)throw Error('Server engine unavailable');const value=alignEngineResponse(await response.json(),data.length,Math.min(data.length,MAX_ENGINE_BARS));if(enginePending!==sig||controller.signal.aborted)return;
       if(!Array.isArray(value.center)||value.center.length!==data.length||!value.bb||!Array.isArray(value.bb.upper))throw Error('Invalid engine output');
       // Diagnostic only: never synthesize missing confluence values or signals.
       const plotKeys=['center','upper','lower','vwapUpper','vwapLower'];
       const plotCounts=Object.fromEntries(plotKeys.map(key=>[key,Array.isArray(value[key])?value[key].filter(Number.isFinite).length:0]));
       if(plotKeys.some(key=>plotCounts[key]===0))console.warn('[Heisenberg] Overlay data unavailable', {symbol:market,frame,candles:data.length,plotCounts,volumeCandles:data.filter(b=>Number.isFinite(b.volume)).length});
       engineResult=value;engineKey=sig;engineContext=context;engineError=false;draw();
     }catch(error){if(!controller.signal.aborted&&enginePending===sig){engineError=true;$('engineStatus').textContent='Heisenberg server unavailable';setTimeout(()=>{if(enginePending===sig){enginePending='';draw();}},15000);}}
   },250);}
 }
 // Preserve the last valid MTF reading during a refresh. Do not display a
 // previous symbol, timeframe or settings as though they were current.
 const pending=emptyEngine(data.length);
 if(engineResult&&engineContext===context&&engineResult.table){
   pending.table={...engineResult.table};
   // Reuse the last fully computed overlay only when candle indices still match.
   // A changed history length needs a fresh server result; never shift signals.
   if(engineResult.center?.length===data.length){
     return engineResult;
   }
 }
 return pending;
}
function syncMobileMTFStrip(){
 const strip=document.getElementById('cxMobileMTFStrip');if(!strip)return;
 const states=new Map(Array.from(document.querySelectorAll('#mtfRows tr'),row=>[row.querySelector('th')?.textContent,row.querySelector('td')?.className]));
 for(const cell of strip.children){const label=cell.dataset.frame,state=states.get(label)||'unavailable';const direction=['bullish','bearish','neutral'].includes(state)?state:'unavailable';cell.dataset.trend=direction;cell.textContent=label+' '+({bullish:'↑',bearish:'↓',neutral:'—',unavailable:'—'}[direction]);cell.setAttribute('aria-label',label+' '+direction);}
}
let lastMTFRenderKey='';
function updateMTF(engine) {
  const mtfRenderKey=JSON.stringify([EngineSettings.style.tables,engine.table,engineError,markets[selected].symbol,frame,TramaSettings.settings]);
  if(lastMTFRenderKey===mtfRenderKey)return;
  lastMTFRenderKey=mtfRenderKey;
  document.querySelector('.mtf-table').style.visibility=EngineSettings.style.tables?'visible':'hidden';
  const body = $('mtfRows');
  body.replaceChildren();
  Object.entries(engine.table).forEach(([timeframe,state])=>{
    const row=document.createElement('tr'),tf=document.createElement('th'),trend=document.createElement('td');
    tf.scope='row';tf.textContent=chartTimeframeLabel(timeframe);
    trend.textContent='';trend.className=state.toLowerCase();trend.setAttribute('aria-label',tf.textContent+' '+state);
    trend.title=state==='Unavailable'?'Needs candles and volume for this timeframe':tf.textContent+' · '+state;
    row.dataset.trend=trend.className;row.append(tf,trend);body.append(row);
  });
  syncMobileMTFStrip();
  $('tramaLabel').textContent=[TramaSettings.settings.inputs?TramaSettings.settings.length+' · '+TramaSettings.settings.source:'',TramaSettings.settings.values?(()=>{const v=TramaSettings.series(bars()).at(-1);return Number.isFinite(v)?v.toFixed(TramaSettings.settings.precision==='default'?3:Number(TramaSettings.settings.precision)):'';})():''].filter(Boolean).join(' · ');
  $('engineStatus').textContent = engineError ? 'Heisenberg server unavailable' : bars().length && !entry()?.reference && bars().every(bar => Number.isFinite(bar.volume))
    ? 'Heisenberg active · closed candles'
    : 'Heisenberg awaits OHLC + volume';
}
let mtfRequest=0;
async function loadMTF(){
  if(!apiKey)return;
  const id=++mtfRequest,symbol=markets[selected].symbol,secret=apiKey;
  for(const tf of ['1min','5min','15min','30min','1h','4h']){
    if(id!==mtfRequest||symbol!==markets[selected].symbol||secret!==apiKey)return;
    if(Date.now()-(cache.get(symbol+'|'+tf)?.fetchedAt||0)<60000)continue;
    try{
      const url=new URL('https://api.twelvedata.com/time_series');url.search=new URLSearchParams({symbol,interval:tf,outputsize:'500',timezone:'UTC',apikey:secret});
      const response=await fetch(url,{signal:AbortSignal.timeout(20000),referrerPolicy:'no-referrer'});const json=await response.json();if(!response.ok||json.status==='error')throw Error(json.message||'MTF feed unavailable');
      if(id!==mtfRequest||symbol!==markets[selected].symbol||secret!==apiKey)return;
      cache.set(symbol+'|'+tf,{bars:normalize(json.values),source:'Twelve Data · '+tf,fetchedAt:Date.now()});render();
    }catch(error){$('engineStatus').textContent='MTF incomplete · check data access';break;}
  }
}

const key = () => markets[selected].symbol+'|'+frame;
const entry = () => cache.get(key());
const bars = () => entry()?.bars || [];
function saveOpenMarkets(){try{ChartStorage.setItem('market-watch-open-v2',JSON.stringify(markets.map(m=>m.symbol)));}catch{}}
function selectMarket(index){if(!markets[index])return;clearWheelFlower();verticalScales.price={factor:1,center:null};$('chartNotice').hidden=true;selected=index;offset=-Math.round(count*.05);hover=-1;crosshair=null;requestId++;render();if(!entry())loadFeed();else if(apiKey)loadMTF();else loadNativeMTF();}
function removeOpenMarket(symbol){const index=markets.findIndex(m=>m.symbol===symbol);if(index<0)return;if(markets.length===1){showFeedNotice('Keep at least one market open. Add another market before removing this one.');return;}const active=markets[selected].symbol;markets.splice(index,1);const retained=markets.findIndex(m=>m.symbol===active);selected=retained>=0?retained:Math.min(index,markets.length-1);saveOpenMarkets();renderMarketCards();selectMarket(selected);LiveStream.reload();document.dispatchEvent(new Event('openmarketschange'));}
function renderMarketCards(){
 $('markets').replaceChildren();markets.forEach((market,index)=>{
  const card=document.createElement('div');card.className='market-card';const button=document.createElement('button');button.type='button';button.className='market-select';button.style.setProperty('--accent',colors[index%colors.length]);
  const name=document.createElement('span');name.className='market-name';name.textContent=market.name;name.title=market.symbol;
  const price=document.createElement('strong');price.className='market-price';price.textContent='—';
  const detail=document.createElement('small');detail.className='market-quote-status';detail.textContent='Connecting quote';const light=document.createElement('i');light.className='price-light';button.append(name,price,detail,light);button.onclick=()=>selectMarket(index);
  card.append(button);$('markets').append(card);
 });
}
renderMarketCards();
function render(){const market=markets[selected];document.documentElement.style.setProperty('--selected',colors[selected%colors.length]);$('marketTitle').textContent=market.name;$('symbol').textContent=market.symbol+(entry()?.reference?' · Reference price line · ':chartStyle==='candles'?' · Candles · ':' · Price line · ')+({'2h':'2 hour','1week':'Weekly','1month':'Monthly','1day':'Daily','4h':'4 hour','1h':'1 hour','30min':'30 minute','15min':'15 minute','5min':'5 minute','1min':'1 minute'}[frame]);$('category').textContent=market.category;const attribution=$('attribution');attribution.hidden=!(entry()?.reference&&market.category==='PRECIOUS METAL');attribution.href='https://standardbullion.com/market-data';attribution.textContent='Data by Standard Bullion';$('priceChart').setAttribute('aria-label',entry()?.reference?'Daily reference price line with Bollinger Bands':'Candlestick chart with Bollinger Bands and VWAP');document.querySelectorAll('#markets .market-select').forEach((button,i)=>{button.classList.toggle('active',i===selected);});document.querySelectorAll('[data-frame]').forEach(button=>button.classList.toggle('active',button.dataset.frame===frame));const data=bars(),last=data.at(-1),previous=data.at(-2);$('empty').hidden=!!data.length;const intraday=frame!=='1day';$('empty').querySelector('h3').textContent=intraday?'Intraday data needed':'Loading market history';$('empty').querySelector('p').textContent=intraday?'Waiting for Live feed candles. If its request/quota limit is reached, loading resumes after the provider allows requests.':'Daily reference history loads automatically. Use Refresh if the provider is temporarily unavailable.';$('lastPrice').textContent=last?format(last.close):'—';$('change').textContent=previous?((last.close-previous.close)>=0?'+':'')+((last.close/previous.close-1)*100).toFixed(2)+'% · vs previous observation':last?'Last candle '+last.date:'Connect a feed to see prices';$('dataStatus').textContent=entry()?entry().source+' · '+data.length+' candles · last '+last.date:'Awaiting market data';$('feedState').textContent=apiKey?'● Custom feed':entry()?'● Daily history connected':'◌ Loading daily history';$('bbLabel').textContent=config.bbPeriod+', '+config.bbMult;$('rsiLabel').textContent=config.rsiPeriod+' · Wilder';$('maLabel').textContent=config.maPeriod+' · SMA';$('anchorLabel').textContent=[VwapAA.settings.inputs?VwapAA.settings.anchor+' · '+VwapAA.settings.source+' · '+(VwapAA.settings.mode==='stdev'?'σ':'%')+' '+VwapAA.settings.multipliers.filter((_,i)=>VwapAA.settings.enabled[i]).join(', '):'',VwapAA.settings.values&&data.length?(()=>{const v=VwapAA.plots(data,frame)[0].values.at(-1);return Number.isFinite(v)?v.toFixed(VwapAA.settings.precision==='default'?3:Number(VwapAA.settings.precision)):'';})():''].filter(Boolean).join(' · ');$('vwapStatus').textContent=data.length?(data.every(b=>Number.isFinite(b.volume))?'VWAP uses supplied volume · '+$('anchorLabel').textContent:'VWAP unavailable where volume is missing'):'VWAP requires volume supplied by your feed.';updateLiveQuoteLabels();draw();setTimeout(()=>{ensureBBHistory();},0);}

function syncIndicatorButtons(){
  if($('chartTicker'))$('chartTicker').textContent=markets[selected].symbol;
  const canUseCandles=bars().length>0&&!entry()?.reference;
  $('candlesStyle').classList.toggle('active',canUseCandles&&chartStyle==='candles');
  $('ohlcStyle').classList.toggle('active',canUseCandles&&chartStyle==='ohlc');$('ohlcStyle').setAttribute('aria-pressed',String(canUseCandles&&chartStyle==='ohlc'));$('lineStyle').classList.toggle('active',!canUseCandles||chartStyle==='line');
  $('candlesStyle').setAttribute('aria-pressed',String(canUseCandles&&chartStyle==='candles'));
  $('lineStyle').setAttribute('aria-pressed',String(!canUseCandles||chartStyle==='line'));
  $('candlesStyle').title=canUseCandles?'Green/red candlesticks with price wicks':'Candlesticks require open, high, low and close history. Current feed is a daily reference-price line.';
  document.querySelectorAll('.legend label, .rsi-header label').forEach(label=>{
    const input=label.querySelector('input');
    label.classList.toggle('indicator-enabled',input.checked);
  });
}

function format(value,symbol=markets[selected].symbol){if(symbol.endsWith('/USDT')){const digits=symbol.startsWith('BTC/')?2:symbol.startsWith('ETH/')?2:symbol.startsWith('SOL/')?4:symbol.startsWith('DOGE/')?6:5;return value.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits});}const digits=symbol.includes('/')&&!symbol.startsWith('X')&&!symbol.endsWith('JPY')?5:3;return value.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits});}
function normalize(rows){if(!Array.isArray(rows)||!rows.length)throw Error('The feed returned no candles for this pair.');const result=rows.map(row=>{const date=String(row.datetime??row.date??'').replace(' ','T');const time=Date.parse(date.match(/T/) && !/[Zz]|[+-]\d\d:\d\d$/.test(date)?date+'Z':date);const bar={date,time,open:Number(row.open),high:Number(row.high),low:Number(row.low),close:Number(row.close),volume:row.volume===undefined||row.volume===null||row.volume===''?null:Number(row.volume)};if(!Number.isFinite(time)||![bar.open,bar.high,bar.low,bar.close].every(n=>Number.isFinite(n)&&n>0)||bar.high<Math.max(bar.open,bar.close)||bar.low>Math.min(bar.open,bar.close)||bar.high<bar.low||(bar.volume!==null&&(!Number.isFinite(bar.volume)||bar.volume<0)))throw Error('Invalid candle. Check dates, OHLC prices, and volume.');return bar;}).sort((a,b)=>a.time-b.time);if(new Set(result.map(b=>b.time)).size!==result.length)throw Error('Duplicate candle dates. Import one candle per timestamp.');return result;}
async function loadFeed(){if(!apiKey){
  const symbol=markets[selected].symbol,targetFrame=frame;
  try{
    const native=await fetchNativeHistory(symbol,targetFrame);
    cache.set(symbol+'|'+targetFrame,native);replayRecentTick(symbol);
    if(symbol===markets[selected].symbol&&targetFrame===frame){$('chartNotice').hidden=true;render();loadNativeMTF();}
  }catch(error){
    if(symbol===markets[selected].symbol&&targetFrame===frame){if(frame==='1day')await loadPublic(selected);showFeedNotice(error.name==='TimeoutError'||error.name==='AbortError'?'Candle history is taking longer to load. Press Refresh to retry.':error.message);loadNativeMTF();}
  }
  return;
}const targetKey=key(),id=++requestId,symbol=markets[selected].symbol,interval=frame;$('dataStatus').textContent='Loading '+symbol+'…';$('feedError').textContent='';const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),20000);try{const url=new URL('https://api.twelvedata.com/time_series');url.search=new URLSearchParams({symbol,interval,outputsize:'500',timezone:'UTC',apikey:apiKey});const response=await fetch(url,{signal:controller.signal,referrerPolicy:'no-referrer'});const json=await response.json();if(id!==requestId)return;if(!response.ok||json.status==='error')throw Error(json.message||'Provider request failed. Check your key and plan access.');const data=normalize(json.values);cache.set(targetKey,{bars:data,source:'Twelve Data · loaded '+new Date().toISOString().slice(0,16).replace('T',' ')+' UTC',fetchedAt:Date.now()});offset=-Math.round(count*.05);$('dataDialog').close();render();if($('engineOn').checked)loadMTF();}catch(error){if(id!==requestId)return;const message=error.name==='AbortError'?'Provider request timed out. Try Refresh.':error.message.replaceAll(apiKey,'[key]');$('feedError').textContent=message;$('dataStatus').textContent='Feed error · '+message;}finally{clearTimeout(timer);}}
function canvasContext(canvas){const rect=canvas.getBoundingClientRect(),ratio=window.devicePixelRatio||1;const pixelWidth=Math.round(rect.width*ratio),pixelHeight=Math.round(rect.height*ratio);if(canvas.width!==pixelWidth||canvas.height!==pixelHeight){canvas.width=pixelWidth;canvas.height=pixelHeight;}const ctx=canvas.getContext('2d');ctx.setTransform(ratio,0,0,ratio,0,0);if(desktopWhite())window.ChartThemeSurface(ctx,'#ffffff');else ctx.fillStyle=document.documentElement.classList.contains('cx-mobile-chart')?'#000000':'#101010';ctx.fillRect(0,0,rect.width,rect.height);return {ctx,width:rect.width,height:rect.height};}
// Cache full-history studies across crosshair and pan frames. Invalidate on the
// active candle content, selected market/frame, settings, or higher-timeframe input.
let cachedChartStudies=null;
function getCachedChartStudies(data){
 const higher=cache.get(markets[selected].symbol+'|'+BBSettings.settings.timeframe)?.bars;
 const last=data.at(-1);
 const key=JSON.stringify([markets[selected].symbol,frame,data.length,last?.time,last?.open,last?.high,last?.low,last?.close,last?.volume,BBSettings.settings,OscSettings.rsi,OscSettings.ma,VwapAA.settings,TramaSettings.settings,higher?.length,higher?.at(-1)?.time,higher?.at(-1)?.close]);
 if(cachedChartStudies?.key===key)return cachedChartStudies.value;
 const value={close:data.map(b=>b.close),bbPlots:BBSettings.plots(data,frame,higher),osc:OscSettings.series(data),aaPlots:VwapAA.plots(data,frame),tramaPlot:TramaSettings.series(data)};
 cachedChartStudies={key,value};return value;
}
function drawHollowCandle(ctx,bar,cx,y,step){
 const mobile=document.documentElement.classList.contains('cx-mobile-chart');
 const top=Math.min(y(bar.open),y(bar.close)),bottom=Math.max(y(bar.open),y(bar.close));
 // Mobile detail-only adjustment: use more of the existing candle slot without changing spacing or zoom.
 const width=Math.max(1,step*.68);
 const color=bar.close>=bar.open?'#64c3a5':'#e07982';
 ctx.save();ctx.strokeStyle=color;ctx.lineWidth=1;ctx.setLineDash([]);
 if(mobile){
  // Snap the body to physical pixels, not fractional CSS pixels. Keep each body inside its slot.
  const dpr=window.devicePixelRatio||1, center=cx*dpr;
  const l=Math.ceil(center-step*dpr/2), r=Math.floor(center+step*dpr/2);
  const slot=r-l, gap=slot>=4?Math.max(1,Math.round(dpr*.8)):0, w=Math.max(0,slot-gap);
  const left=l+Math.floor(gap/2), right=left+w;
  const ink=desktopWhite()?(bar.close>=bar.open?'#198c68':'#c94559'):(bar.close>=bar.open?'#83E5B1':'#F28B96');
  ctx.globalAlpha=1;ctx.globalCompositeOperation='source-over';ctx.fillStyle=ink;
  const wick=Math.floor(center), hi=Math.round(y(bar.high)*dpr), lo=Math.round(y(bar.low)*dpr);
  const t=Math.round(top*dpr), bot=Math.max(t+1,Math.round(bottom*dpr));
  ctx.fillRect(wick/dpr,hi/dpr,1/dpr,Math.max(1,lo-hi)/dpr);
  const border=Math.max(1,Math.round(dpr*.85));
  if(w>2*border && bot-t>2*border){
   ctx.fillRect(left/dpr,t/dpr,w/dpr,(bot-t)/dpr);
   if(desktopWhite())window.ChartThemeSurface(ctx,'#ffffff');else ctx.fillStyle='#000000';ctx.fillRect((left+border)/dpr,(t+border)/dpr,(w-2*border)/dpr,(bot-t-2*border)/dpr);
  }else if(w>0){ctx.fillRect(left/dpr,t/dpr,w/dpr,(bot-t)/dpr);}
  ctx.restore();return;
 }
 ctx.beginPath();ctx.moveTo(cx,y(bar.high));ctx.lineTo(cx,y(bar.low));ctx.stroke();
 if(bottom-top>=1){
  if(desktopWhite())window.ChartThemeSurface(ctx,'#ffffff');else ctx.fillStyle='#000000';ctx.fillRect(cx-width/2,top,width,bottom-top);
  ctx.strokeStyle=color;ctx.strokeRect(cx-width/2+.5,top+.5,Math.max(0,width-1),Math.max(0,bottom-top-1));
 }else{
  ctx.beginPath();ctx.moveTo(cx-width/2,top);ctx.lineTo(cx+width/2,top);ctx.stroke();
 }
 ctx.restore();
}
// Pointer-only frames must not schedule server analysis or rebuild engine request signatures.
// Price/feed/settings changes still call draw() and refresh the engine normally.
let zoomPriceOverride=null;
// Continuous mobile vertical grid across the two independently rendered canvases.
// The bridge is measured from DOM rectangles (not hard-coded pane heights), so it
// follows RSI resizing and never changes candles, indicators or the price scale.
let mobileGridBridge=null;
function drawMobileGridBridge(){
 const shell=document.querySelector('.chart-shell');
 const price=document.getElementById('priceChart');
 const rsi=document.getElementById('rsiChart');
 const mobile=document.documentElement.classList.contains('cx-mobile-chart');
 if(!shell||!price||!rsi)return;
 if(!mobile||!rsi.getClientRects().length||shell.classList.contains('osc-pane-collapsed')||shell.classList.contains('osc-pane-absent')){
  if(mobileGridBridge)mobileGridBridge.style.display='none';
  return;
 }
 if(!mobileGridBridge){
  mobileGridBridge=document.createElement('canvas');
  mobileGridBridge.id='cxMobileGridBridge';
  mobileGridBridge.setAttribute('aria-hidden','true');
  Object.assign(mobileGridBridge.style,{position:'absolute',pointerEvents:'none',zIndex:'2',display:'block'});
  shell.appendChild(mobileGridBridge);
 }
 const sr=shell.getBoundingClientRect(),pr=price.getBoundingClientRect(),rr=rsi.getBoundingClientRect();
 const top=pr.bottom-28, bottom=rr.top+15;
 const width=pr.width,height=bottom-top;
 if(!(width>80&&height>0)) {mobileGridBridge.style.display='none';return;}
 const dpr=window.devicePixelRatio||1;
 Object.assign(mobileGridBridge.style,{display:'block',left:(pr.left-sr.left)+'px',top:(top-sr.top)+'px',width:width+'px',height:height+'px'});
 const pw=Math.round(width*dpr),ph=Math.round(height*dpr);
 if(mobileGridBridge.width!==pw)mobileGridBridge.width=pw;
 if(mobileGridBridge.height!==ph)mobileGridBridge.height=ph;
 const ctx=mobileGridBridge.getContext('2d');
 ctx.setTransform(dpr,0,0,dpr,0,0);
 ctx.clearRect(0,0,width,height);
 ctx.strokeStyle=desktopWhite()?'#D5DDE5':'#454B54';ctx.lineWidth=desktopWhite()?.6:1;ctx.setLineDash(desktopWhite()?[]:[4,4]);
 // Exactly the same 11 X positions as the price and RSI canvas grid.
 for(let i=0;i<11;i++){
  const x=Math.round(15+(width-79)*i/10)+.5;
  ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,height);ctx.stroke();
 }
 ctx.setLineDash([]);
}
function mobileOscClosed(){const shell=document.querySelector('.chart-shell');return document.documentElement.classList.contains('cx-mobile-chart')&&!!shell&&(shell.classList.contains('osc-pane-collapsed')||shell.classList.contains('osc-pane-absent'));}
function priceBottomInset(){return mobileOscClosed()?1:28;}
function draw(pointerOnly=false){
 const currentData=bars();
 const currentContext=JSON.stringify([markets[selected].symbol,frame,EngineSettings.inputs]);
 const engine=pointerOnly
   ? (engineResult&&engineContext===currentContext&&engineResult.center?.length===currentData.length
       ? engineResult : emptyEngine(currentData.length))
   : computeEngine();
 if(!pointerOnly)syncIndicatorButtons();
 updateMTF(engine);const data=bars(),viewStart=data.length-count-offset,start=Math.max(0,Math.floor(viewStart)),end=Math.min(data.length,Math.ceil(viewStart+count)),visible=data.slice(start,Math.max(start,end));const oscStartFloat=data.length-oscView.count-oscView.offset,oscStart=Math.max(0,Math.floor(oscStartFloat)),oscEnd=Math.min(data.length,Math.ceil(oscStartFloat+oscView.count));const studies=getCachedChartStudies(data),{close,bbPlots,osc,aaPlots,tramaPlot}=studies,rsi=osc.rsi,ma=osc.ma,vwap=aaPlots[0].values;
 const mobileCaption=document.getElementById('cxMobileOscCaption');
 if(mobileCaption){
  const latest=values=>{for(let i=values.length-1;i>=0;i--)if(Number.isFinite(values[i]))return values[i];return null;};
  const valueText=(value,precision)=>value===null?'—':value.toFixed(precision==='default'?2:Math.max(0,Math.min(8,Number(precision)||0)));
  const parts=[];
  if($('rsiOn').checked&&OscSettings.rsi.show)parts.push('RSI('+OscSettings.rsi.length+') '+valueText(latest(rsi),OscSettings.rsi.precision));
  if($('maOn').checked&&OscSettings.ma.show)parts.push('MA('+OscSettings.ma.length+') '+valueText(latest(ma),OscSettings.ma.precision));
  mobileCaption.hidden=mobileOscClosed();
  mobileCaption.textContent=mobileOscClosed()?'':parts.join('  ');
 }
const bbDigits=BBSettings.settings.precision==='default'?3:Number(BBSettings.settings.precision);$('bbOn').closest('label').title=[BBSettings.settings.inputs?BBSettings.settings.length+' · '+BBSettings.settings.ma+' · '+BBSettings.settings.source+' · '+BBSettings.settings.mult+'σ':'',BBSettings.settings.values?bbPlots.map((p,i)=>['Basis','Upper','Lower'][i]+': '+(Number.isFinite(p.values.at(-1))?p.values.at(-1).toFixed(bbDigits):'—')).join(' · '):''].filter(Boolean).join(' | ');const top=canvasContext($('priceChart')),bottom=canvasContext($('rsiChart'));const left=15,right=64;
// Shared mobile price ticks: grid and labels MUST use the identical values.
function mobilePriceTicks(minimum,maximum,plotHeight){
 const span=maximum-minimum;
 if(!(span>0))return [];
 const jpy=markets[selected].symbol.endsWith('JPY');
 // The approved USD/JPY M1 opening scale uses 0.015 without altering bounds.
 // On pinch/axis zoom or other instruments, select a readable adaptive interval.
 const opening=jpy&&markets[selected].symbol==='USD/JPY'&&frame==='1min'&&verticalScales.price.factor===1&&verticalScales.price.center===null&&zoomPriceOverride===null&&wheelFlowerSpan===null;
 const target=Math.max(2,Math.floor(plotHeight/32));
 const raw=span/target;
 const magnitude=10**Math.floor(Math.log10(raw));
 const multiples=[1,1.5,2,2.5,3,4,5,7.5,10];
 const spacing=opening?.015:(multiples.find(v=>v*magnitude>=raw-1e-12)||10)*magnitude;
 const first=Math.ceil(minimum/spacing-1e-8);
 const ticks=[];
 for(let i=first;i*spacing<=maximum+1e-8&&ticks.length<150;i++)ticks.push(i*spacing);
 return ticks;
}
function grid(chart,minimum,maximum,steps){
 const {ctx,width,height}=chart, mobile=document.documentElement.classList.contains('cx-mobile-chart');
 const jpy=markets[selected].symbol.endsWith('JPY'), span=maximum-minimum;
 if(!(span>0))return;
 ctx.save();ctx.font=mobile?'12px system-ui':'600 13px system-ui';
 const plotHeight=height-15-priceBottomInset(),plotWidth=width-right-left;
 const decimals=jpy?3:markets[selected].category==='FOREIGN EXCHANGE'?5:maximum>100?2:3;
 let ticks=[];
 if(mobile){
  ticks=mobilePriceTicks(minimum,maximum,plotHeight);
 }else if(jpy){
  const raw=Math.max(desktopWhite()?.01:.001,span/Math.max(1,Math.floor((height-43)/25)));
  const power=10**Math.floor(Math.log10(raw));
  const spacing=Math.max(.001,([1,2,2.5,5,10].find(n=>n*power>=raw)||10)*power);
  for(let i=Math.ceil(minimum/spacing-1e-9);i<=Math.floor(maximum/spacing+1e-9)&&ticks.length<200;i++)ticks.push(i*spacing);
 }else {const n=Math.max(2,Math.floor(plotHeight/26));const raw=span/n,power=10**Math.floor(Math.log10(raw)),spacing=([1,2,2.5,5,10].find(v=>v*power>=raw)||10)*power;for(let i=Math.ceil(minimum/spacing);i*spacing<=maximum&&ticks.length<200;i++)ticks.push(i*spacing); }
 ctx.strokeStyle=mobile?(desktopWhite()?'#D5DDE5':'#454B54'):document.documentElement.dataset.theme==='light'?'#D5DDE5':'#202c39';ctx.lineWidth=mobile?1:.6;
 if(mobile&&!desktopWhite())ctx.setLineDash([4,4]);
 let previousLabel=-Infinity, previousPriceLabel=null;
 for(const value of [...ticks].reverse()){
  const y=15+plotHeight*(maximum-value)/span;
  if(y<15||y>height-priceBottomInset())continue;
  ctx.beginPath();ctx.moveTo(left,Math.round(y)+.5);ctx.lineTo(width-right,Math.round(y)+.5);ctx.stroke();
  if(mobile)continue; // Mobile axis labels are drawn last, above overlays, with collision avoidance.
  if(y-previousLabel<19||desktopPrice(value,decimals)===previousPriceLabel)continue;
  previousPriceLabel=desktopPrice(value,decimals);
  previousLabel=y;ctx.fillStyle=desktopWhite()?'#263442':'#ffffff';
  ctx.fillText(data.length?desktopPrice(value,decimals):'—',width-right+5,Math.min(height-30,Math.max(24,y+4)));
 }
 if(desktopWhite()&&!mobile){ctx.strokeStyle="#E7ECF1";for(let i=1;i<ticks.length;i++){const py=15+plotHeight*(maximum-(ticks[i]+ticks[i-1])/2)/span;ctx.beginPath();ctx.moveTo(left,py);ctx.lineTo(width-right,py);ctx.stroke();}}
 const columns=mobile?11:desktopWhite()?Math.max(5,Math.min(18,Math.floor(plotWidth/80))):5;
 for(let i=0;i<columns;i++){
  const x=Math.round(left+plotWidth*i/(columns-1))+.5;
  ctx.beginPath();ctx.moveTo(x,15);ctx.lineTo(x,mobileOscClosed()?height-.5:height-28);ctx.stroke();
 }
 if(mobileOscClosed()){ctx.setLineDash([]);ctx.strokeStyle='#b9bfc4';ctx.beginPath();ctx.moveTo(left,height-.5);ctx.lineTo(width-right,height-.5);ctx.stroke();}
 ctx.restore();
}
let low=0,high=1;if(visible.length){// Candle prices alone define autoscale; overlay toggles must not resize the candles.
const values=visible.flatMap(b=>[b.low,b.high]);low=Math.min(...values);high=Math.max(...values);const pad=Math.max((high-low)*.08,high*.0001);low-=pad;high+=pad;}const autoCenter=(high+low)/2,range=(high-low)/verticalScales.price.factor;const priceCenter=zoomPriceOverride?.center??verticalScales.price.center??autoCenter;const effectiveRange=zoomPriceOverride?.span??wheelFlowerSpan??range;currentPriceBounds={center:priceCenter,span:effectiveRange};low=priceCenter-effectiveRange/2;high=priceCenter+effectiveRange/2;grid(top,low,high,5);const mobileAxisReserved=[];const plotWidth=top.width-right-left,step=plotWidth/count,x=i=>left+(start-viewStart+i+.5)*step,y=value=>15+(high-value)/(high-low)*(top.height-15-priceBottomInset()),ry=value=>document.documentElement.classList.contains('cx-mobile-chart')?(bottom.height-1)-(value/100)*Math.max(1,bottom.height-1):15+(verticalScales.rsi.center+50/verticalScales.rsi.factor-value)/(100/verticalScales.rsi.factor)*(bottom.height-43);function line(chart,values,color,mapY,style){const isOsc=chart===bottom,sliceStart=isOsc?oscStart:start,sliceEnd=isOsc?oscEnd:end,plotX=isOsc?(i=>left+(oscStart-oscStartFloat+i+.5)*(bottom.width-right-left)/oscView.count):x;const {ctx}=chart;ctx.strokeStyle=color;ctx.lineWidth=color==='#ffe638'?3:color==='#ff263e'?2.5:(color==='#3293ff'||color==='#ff334c')?2:1.4;if(style){ctx.lineWidth=style.width;ctx.setLineDash(style.style==='dashed'?[7,5]:style.style==='dotted'?[2,4]:[]);}ctx.beginPath();let active=false;values.slice(sliceStart,sliceEnd).forEach((value,i)=>{if(!Number.isFinite(value)){active=false;return;}if(active)ctx.lineTo(plotX(i),mapY(value));else ctx.moveTo(plotX(i),mapY(value));active=true;});ctx.stroke();ctx.setLineDash([]);}
// Drawing coordinates use the same viewport transform as candles.
const duration=chartDurations[frame]||60000;
const timeAt=i=>{const k=Math.max(0,Math.min(data.length-1,Math.floor(i)));return data[k].time+(i-k)*(data[k+1]?.time-data[k].time||duration);};
const indexAt=t=>{let a=0,b=data.length-1;while(a<b){const m=Math.ceil((a+b)/2);if(data[m].time<=t)a=m;else b=m-1;}return a+(t-data[a].time)/(data[a+1]?.time-data[a].time||duration);};
window.CortexaDrawingProjection=data.length?{symbol:markets[selected].symbol,toAnchor(px,py){return {time:timeAt(viewStart+(px-left)/step-.5),price:high-(py-15)/(top.height-15-priceBottomInset())*(high-low)};},toPixel(a){return {x:left+(indexAt(a.time)-viewStart+.5)*step,y:y(a.price)};},bounds:[left,15,top.width-right,top.height-priceBottomInset()]}:null;
if($('bbOn').checked){const c=top.ctx,u=bbPlots[1],l=bbPlots[2];if(BBSettings.settings.background&&u.show&&l.show){c.save();c.fillStyle=BBSettings.settings.fill;c.globalAlpha=BBSettings.settings.opacity/100;let segment=[];const paint=()=>{if(!segment.length)return;c.beginPath();segment.forEach((v,i)=>i?c.lineTo(x(v.i),y(v.u)):c.moveTo(x(v.i),y(v.u)));segment.reverse().forEach(v=>c.lineTo(x(v.i),y(v.l)));c.closePath();c.fill();segment=[];};for(let i=start;i<end;i++){if(Number.isFinite(u.values[i])&&Number.isFinite(l.values[i]))segment.push({i:i-start,u:u.values[i],l:l.values[i]});else paint();}paint();c.restore();}bbPlots.filter(p=>p.show&&p.priceLine).forEach(p=>{const v=p.values.at(-1);if(!Number.isFinite(v))return;c.save();c.strokeStyle=p.color;c.lineWidth=1;c.setLineDash([4,4]);c.beginPath();c.moveTo(left,y(v));c.lineTo(top.width-right,y(v));c.stroke();c.restore();});}
if($('vwapOn').checked){const c=top.ctx;if(VwapAA.settings.background){for(let k=0;k<3;k++){const u=aaPlots[1+k*2],l=aaPlots[2+k*2];if(!u.show||!l.show)continue;c.save();c.fillStyle=VwapAA.settings.fill;c.globalAlpha=VwapAA.settings.opacity/100;let segment=[];const paint=()=>{if(!segment.length)return;c.beginPath();segment.forEach((v,i)=>i?c.lineTo(x(v.i),y(v.u)):c.moveTo(x(v.i),y(v.u)));segment.reverse().forEach(v=>c.lineTo(x(v.i),y(v.l)));c.closePath();c.fill();segment=[];};for(let i=start;i<end;i++){if(Number.isFinite(u.values[i])&&Number.isFinite(l.values[i]))segment.push({i:i-start,u:u.values[i],l:l.values[i]});else paint();}paint();c.restore();}}aaPlots.filter(p=>p.show&&p.priceLine).forEach(p=>{const v=p.values.at(-1);if(!Number.isFinite(v))return;c.save();c.strokeStyle=p.color;c.lineWidth=1;c.setLineDash([4,4]);c.beginPath();c.moveTo(left,y(v));c.lineTo(top.width-right,y(v));c.stroke();c.restore();});}
if($('bbOn').checked){bbPlots.filter(p=>p.show).forEach(p=>line(top,p.values,p.color,y,p));}if(!document.documentElement.classList.contains('cx-mobile-chart')&&!entry()?.reference&&chartStyle==='candles'&&$('priceOn').checked)visible.forEach((bar,i)=>drawHollowCandle(top.ctx,bar,x(i),y,step));if(!entry()?.reference&&chartStyle==='ohlc'&&$('priceOn').checked){const c=top.ctx; c.save();visible.forEach((b,i)=>{const xx=x(i),w=Math.max(1,step*.32);c.strokeStyle=b.close>=b.open?'#55cbb0':'#e76d7f';c.beginPath();c.moveTo(xx,y(b.high));c.lineTo(xx,y(b.low));c.moveTo(xx-w,y(b.open));c.lineTo(xx,y(b.open));c.moveTo(xx,y(b.close));c.lineTo(xx+w,y(b.close));c.stroke();});c.restore();}if((entry()?.reference||chartStyle==='line')&&$('priceOn').checked){line(top,close,'#d8e4ed',y);const ctx=top.ctx;if(visible.length){const last=visible.length-1;ctx.fillStyle='#d8e4ed';ctx.beginPath();ctx.arc(x(last),y(visible[last].close),3.5,0,Math.PI*2);ctx.fill();}}if($('vwapOn').checked){aaPlots.filter(p=>p.show).forEach(p=>line(top,p.values,p.color,y,p));}

if($('tramaOn').checked&&TramaSettings.settings.show){line(top,tramaPlot,TramaSettings.settings.color,y,TramaSettings.settings);}
if($('engineOn').checked&&!entry()?.reference){
 const ctx=top.ctx,style=EngineSettings.style,plots=EngineSettings.plots(engine);
 for(let i=1;i<visible.length;i++){
  const at=start+i,previous=at-1,state=engine.bias[at]==='Bullish'?'bull':engine.bias[at]==='Bearish'?'bear':'neutral';
  if(style.fill&&plots[0].show&&plots[1].show&&[engine.upper[at],engine.lower[at],engine.upper[previous],engine.lower[previous]].every(Number.isFinite)){ctx.save();ctx.globalAlpha=style.fillOpacity/100;ctx.fillStyle=style[state==='bull'?'fillBull':state==='bear'?'fillBear':'fillNeutral'];ctx.beginPath();ctx.moveTo(x(i-1),y(engine.upper[previous]));ctx.lineTo(x(i),y(engine.upper[at]));ctx.lineTo(x(i),y(engine.lower[at]));ctx.lineTo(x(i-1),y(engine.lower[previous]));ctx.closePath();ctx.fill();ctx.restore();}
  plots.filter(p=>p.show&&Number.isFinite(p.values[at])&&Number.isFinite(p.values[previous])).forEach(p=>{ctx.save();ctx.strokeStyle=p[state];ctx.globalAlpha=p.opacity/100;ctx.lineWidth=p.width;ctx.setLineDash(p.style==='dashed'?[7,5]:p.style==='dotted'?[2,4]:[]);ctx.beginPath();ctx.moveTo(x(i-1),y(p.values[previous]));ctx.lineTo(x(i),y(p.values[at]));ctx.stroke();ctx.restore();});
 }
 function marker(signal,text){if(signal.index<start||signal.index>=end)return;const i=signal.index-start,buy=signal.side==='BUY',side=buy?'bull':'bear',mtf=text==='MTF';if(mtf&&!style[side+'Marker'])return;if(!mtf&&!style.paneLabels)return;const bar=data[signal.index],below=mtf?style[side+'Position']==='below':buy,price=below?bar.low:bar.high,py=Math.max(20,Math.min(top.height-40,y(price)+(below?19:-19)));ctx.fillStyle=mtf?style[side+'Color']:buy?'#38af62':'#ee3e56';const shape=mtf?style[side+'Shape']:'label';if(shape==='label'){ctx.fillRect(x(i)-15,py-8,30,16);ctx.fillStyle='#fff';ctx.font='bold 8px system-ui';ctx.fillText(text,x(i)-12,py+3);}else if(shape==='triangle'){ctx.beginPath();ctx.moveTo(x(i),py+(below?-8:8));ctx.lineTo(x(i)-7,py+(below?7:-7));ctx.lineTo(x(i)+7,py+(below?7:-7));ctx.closePath();ctx.fill();}else{ctx.font='bold 20px system-ui';ctx.fillText(below?'↑':'↓',x(i)-7,py+6);}}
 if(document.documentElement.classList.contains('cx-mobile-chart')&&!entry()?.reference&&chartStyle==='candles'&&$('priceOn').checked)visible.forEach((bar,i)=>drawHollowCandle(top.ctx,bar,x(i),y,step));
 engine.signals.forEach(signal=>marker(signal,signal.side));engine.alignment.forEach(signal=>marker(signal,'MTF'));
 const status=[style.inputs?Object.entries(EngineSettings.inputs).map(([k,v])=>k+'='+v).join(', '):'',style.values?plots.map((p,i)=>['Snake Upper','Snake Lower','Snake Center','VWAP Upper','VWAP Lower','BB Upper','BB Lower'][i]+': '+(Number.isFinite(p.values.at(-1))?p.values.at(-1).toFixed(style.precision==='default'?3:Number(style.precision)):'—')).join(' · '):''].filter(Boolean).join(' | ');$('engineOn').closest('label').title=status;
}
if(document.documentElement.classList.contains('cx-mobile-chart')&&!$('engineOn').checked&&!entry()?.reference&&chartStyle==='candles'&&$('priceOn').checked)visible.forEach((bar,i)=>drawHollowCandle(top.ctx,bar,x(i),y,step));
// Price tracking uses the most recent live tick, never the historical window's last close.
// UTC session extremes use the full available session, not the panned viewport.
// Mark incomplete sessions explicitly: do not claim a full-day high/low without coverage.
// UTC day extremes are calculated from the available full session history,
// never from the current viewport. Do not substitute historical days.
const quoteForSession=liveQuotes.get(markets[selected].symbol);
const sessionClock=Number.isFinite(quoteForSession?.timestamp)?quoteForSession.timestamp:Date.now();
const utcStart=Math.floor(sessionClock/86400000)*86400000;
const utcEnd=utcStart+86400000;
const validBars=data.filter(bar=>Number.isFinite(bar.time)&&Number.isFinite(bar.high)&&Number.isFinite(bar.low));
const todayBars=validBars.filter(bar=>bar.time>=utcStart&&bar.time<utcEnd);
// If today's history has not arrived, retain visible reference labels using
// the latest UTC date actually present in the feed (never invented prices).
const latestBarTime=validBars.length?Math.max(...validBars.map(bar=>bar.time)):NaN;
const latestUtcStart=Number.isFinite(latestBarTime)?Math.floor(latestBarTime/86400000)*86400000:NaN;
const sessionBars=todayBars.length?todayBars:validBars.filter(bar=>bar.time>=latestUtcStart&&bar.time<latestUtcStart+86400000);
if(sessionBars.length){
 const quotePrice=Number(quoteForSession?.price);
 const sessionHigh=Math.max(...sessionBars.map(bar=>bar.high),todayBars.length&&Number.isFinite(quotePrice)?quotePrice:-Infinity);
 const sessionLow=Math.min(...sessionBars.map(bar=>bar.low),todayBars.length&&Number.isFinite(quotePrice)?quotePrice:Infinity);
 const firstTime=Math.min(...sessionBars.map(bar=>bar.time));
 const tfDuration=chartDurations[frame]||60000;
 const completeStart=todayBars.length>0&&firstTime<=utcStart+Math.max(tfDuration,60000);
 const digits=markets[selected].category==='FOREIGN EXCHANGE'&&!markets[selected].symbol.endsWith('JPY')?5:3;
 // Keep both captions aligned to the same right edge, with room for the
 // Heisenberg MTF overlay at the far right of the price chart.
 const c=top.ctx,plotRight=top.width-right;
 const labelRight=Math.max(left+115,plotRight-118);
 const labelWidth=112,labelHeight=17;
 const plotTop=15,plotBottom=top.height-priceBottomInset();
 const levels=[{value:sessionHigh,caption:'Day High · UTC',lineColor:'#607b70',textColor:'#a1bfb1'},{value:sessionLow,caption:'Day Low · UTC',lineColor:'#746267',textColor:'#ae9299'}];
 const rendered=[];
 for(const level of levels){
  const rawY=y(level.value);
  if(!Number.isFinite(rawY))continue;
  const py=Math.max(plotTop+12,Math.min(plotBottom-12,rawY));
  c.save();
  c.strokeStyle=desktopWhite()?'#9aa4ad':level.lineColor;c.lineWidth=1;c.setLineDash([3,5]);
  c.beginPath();c.moveTo(left,Math.round(py)+.5);c.lineTo(plotRight,Math.round(py)+.5);c.stroke();c.setLineDash([]);
  // Session prices are essential: keep their axis tags even if the caption
  // has to move to avoid the MTF overlay.
  const priceText=desktopPrice(level.value,digits);
  c.font='bold 11px system-ui';c.textAlign='left';
  const tagX=plotRight+2,tagH=17,tagW=Math.max(right-4,c.measureText(priceText).width+12);
  c.fillStyle=desktopWhite()?'#edf2f7':'#18232e';c.fillRect(tagX,py-tagH/2,tagW,tagH);
  c.strokeStyle=desktopWhite()?'#9aa4ad':level.lineColor;c.strokeRect(tagX+.5,py-tagH/2+.5,tagW-1,tagH-1);
  c.fillStyle=desktopWhite()?'#263442':'#e4edf4';c.fillText(priceText,tagX+5,py+4);
  c.restore();
  mobileAxisReserved.push(py);
  rendered.push({py,caption:level.caption,textColor:level.textColor});
 }
 // Render captions in an HTML overlay above canvas drawing layers.
 const chartWrap=$('priceChart').parentElement;
 let captionLayer=chartWrap.querySelector('#chartDayCaptionLayer');
 if(!captionLayer){captionLayer=document.createElement('div');captionLayer.id='chartDayCaptionLayer';captionLayer.setAttribute('aria-label','UTC daily high and low');chartWrap.append(captionLayer);}
 captionLayer.replaceChildren();
 const canvasRect=$('priceChart').getBoundingClientRect(),wrapRect=chartWrap.getBoundingClientRect();
 const scaleX=canvasRect.width/Math.max(1,top.width),scaleY=canvasRect.height/Math.max(1,top.height);
 const captionX=Math.max(75,(labelRight-8)*scaleX+canvasRect.left-wrapRect.left);
 rendered.sort((a,b)=>a.py-b.py);
 for(let i=0;i<rendered.length;i++){
  const item=rendered[i];let labelY=Math.max(plotTop+12,Math.min(plotBottom-12,item.py-9));
  if(i&&labelY<rendered[i-1].labelY+16)labelY=rendered[i-1].labelY+16;
  item.labelY=Math.min(plotBottom-10,labelY);
  const label=document.createElement('span');label.className='chart-day-caption';label.textContent=item.caption;
  label.style.color=desktopWhite()?'#263442':item.textColor;label.style.left=captionX+'px';label.style.top=(item.labelY*scaleY+canvasRect.top-wrapRect.top)+'px';captionLayer.append(label);
 }
 const note=document.getElementById('chartDayLevelsStatus');
 if(note)note.textContent=todayBars.length?(completeStart?'UTC session high/low from available feed':'UTC high/low · partial session history'):'Latest available UTC session (not current day)';
}else{
 document.getElementById('chartDayCaptionLayer')?.replaceChildren();
 const note=document.getElementById('chartDayLevelsStatus');
 if(note)note.textContent='UTC day high/low unavailable · no session candles';
}
// Keep it independent of the enabled indicator plots and of day-high/day-low levels.
const latestLiveQuote=liveQuotes.get(markets[selected].symbol);
const liveValue=Number(latestLiveQuote?.price);
const mobileSpread=Number.isFinite(latestLiveQuote?.bid)&&Number.isFinite(latestLiveQuote?.ask)&&latestLiveQuote.bid>0&&latestLiveQuote.ask>=latestLiveQuote.bid;
let paintMobileSpread=null;
if(mobileSpread){paintMobileSpread=()=>{
 const c=top.ctx,edge=top.width-right,lo=15,hi=top.height-priceBottomInset(),h=18;
 const desktop=!matchMedia('(max-width:760px)').matches;
 const rows=[{label:'ASK',value:latestLiveQuote.ask,color:desktop?'#e53949':'#D8757E'},{label:'BID',value:latestLiveQuote.bid,color:desktop?'#209b70':'#42D7A0'}].map(r=>({...r,py:y(r.value)})).filter(r=>r.py>=lo&&r.py<=hi);
 if(hi-lo>=h*2){
 rows.forEach(r=>r.tag=Math.max(lo+h/2,Math.min(hi-h/2,r.py)));
 if(rows.length===2&&rows[1].tag-rows[0].tag<h+2){const mid=(rows[0].tag+rows[1].tag)/2;rows[0].tag=Math.max(lo+h/2,Math.min(hi-h*1.5-2,mid-(h+2)/2));rows[1].tag=rows[0].tag+h+2;}
 c.save();c.font=desktop?'400 13px system-ui':'bold 13px system-ui';c.textAlign='center';c.textBaseline='middle';
 const digits=markets[selected].category==='FOREIGN EXCHANGE'&&!markets[selected].symbol.endsWith('JPY')?5:3;
 // Keep true price coordinates. For subpixel spreads use a split two-color stroke,
 // with the ASK above BID, rather than hiding one quote or moving the price scale.
 const tight=rows.length===2&&Math.abs(rows[1].py-rows[0].py)<2;
 for(const r of rows){const lineY=desktop?r.py:tight?(rows[0].py+rows[1].py)/2+(r.label==='ASK'?-0.75:0.75):r.py;c.strokeStyle=r.color;c.lineWidth=tight?1.5:1;c.setLineDash(mobileOpeningView()?[]:[6,4]);c.beginPath();c.moveTo(left,lineY);c.lineTo(edge-5,lineY);c.lineTo(edge,r.py);c.lineTo(edge+3,r.tag);c.stroke();c.setLineDash([]);c.fillStyle=r.color;if(desktop&&typeof c.roundRect==='function'){c.beginPath();c.roundRect(edge+3,r.tag-h/2,right-5,h,7);c.fill();}else c.fillRect(edge+3,r.tag-h/2,right-3,h);if(desktop)window.ChartThemeSurface(c,'#ffffff');else c.fillStyle='#fff';const label=desktopPrice(r.value,digits);c.fillText(label,edge+3+(right-3)/2,r.tag,right-7);mobileAxisReserved.push(r.tag);}
 c.restore();
 }
};}else if(Number.isFinite(liveValue)&&liveValue>0){
 const liveColor=desktopWhite()?'#36c99a':latestLiveQuote.direction<0?'#ef5366':'#36c99a';
 const liveY=y(liveValue);
 if(liveY>=15&&liveY<=top.height-priceBottomInset()){
  mobileAxisReserved.push(liveY);
  const c=top.ctx;c.save();c.strokeStyle=liveColor;c.lineWidth=1;c.setLineDash([4,4]);
  c.beginPath();c.moveTo(left,Math.round(liveY)+.5);c.lineTo(top.width-right,Math.round(liveY)+.5);c.stroke();c.restore();
  const precision=markets[selected].category==='FOREIGN EXCHANGE'&&!markets[selected].symbol.endsWith('JPY')?5:3;
  c.save();c.fillStyle=liveColor;c.fillRect(top.width-right+1,liveY-10,right-2,20);
  c.fillStyle=mobileOpeningView()?'#fff':'#071820';c.font='bold 11px system-ui';c.textAlign='right';
  c.fillText(desktopPrice(liveValue,precision),top.width-7,liveY+4);c.restore();
 }
}
if(visible.length){const last=end-1;const tags=[...(!latestLiveQuote?[[data[last].close,colors[selected%colors.length]]]:[]),...($('engineOn').checked&&EngineSettings.style.labels?EngineSettings.plots(engine).filter(p=>p.show).map(p=>[p.values[last],p[engine.bias[last]==='Bullish'?'bull':engine.bias[last]==='Bearish'?'bear':'neutral'],EngineSettings.style.precision]):[]),...($('bbOn').checked&&BBSettings.settings.labels?bbPlots.filter(p=>p.show).map(p=>[p.values[last],p.color,BBSettings.settings.precision]):[]),...($('tramaOn').checked&&TramaSettings.settings.show&&TramaSettings.settings.labels?[[tramaPlot[last],TramaSettings.settings.color]]:[]),...($('vwapOn').checked&&VwapAA.settings.labels?aaPlots.filter(p=>p.show).map(p=>[p.values[last],p.color]):[])];tags.forEach(([value,color,precision])=>{if(!Number.isFinite(value))return;const py=y(value);mobileAxisReserved.push(py);if(desktopWhite())window.ChartThemeSurface(top.ctx,'#ffffff');else top.ctx.fillStyle='#17202b';top.ctx.fillRect(top.width-right+1,py-10,right-3,20);top.ctx.strokeStyle=color;top.ctx.lineWidth=1;top.ctx.strokeRect(top.width-right+1,py-10,right-3,20);top.ctx.fillStyle=desktopWhite()?'#263442':'#ffffff';top.ctx.font='bold 12px system-ui';top.ctx.fillText(desktopPrice(value,precision!==undefined?(precision==='default'?3:Number(precision)):color===TramaSettings.settings.color?(TramaSettings.settings.precision==='default'?3:Number(TramaSettings.settings.precision)):(VwapAA.settings.precision==='default'?3:Number(VwapAA.settings.precision))),top.width-right+5,py+4);});}


if(paintMobileSpread)paintMobileSpread();
// Mobile-only price labels: render after session/live/indicator tags and leave
// occupied label rows clear. This never changes the candle or vertical scale.
if(document.documentElement.classList.contains('cx-mobile-chart') && high>low){
 const c=top.ctx,span=high-low,plotH=top.height-15-priceBottomInset(),axisX=top.width-right+5;
 const jpy=markets[selected].symbol.endsWith('JPY');
 const digits=jpy?3:markets[selected].category==='FOREIGN EXCHANGE'?5:high>100?2:3;
 const ticks=mobilePriceTicks(low,high,plotH);
 c.save();c.font='12px system-ui';c.textAlign='left';c.textBaseline='alphabetic';
 let lastY=-1000;
 for(const price of ticks){
  const yTick=15+plotH*(high-price)/span;
  if(yTick<23||yTick>top.height-priceBottomInset()-6)continue;
  if(mobileAxisReserved.some(y=>Math.abs(y-yTick)<15))continue;
  if(Math.abs(yTick-lastY)<18)continue;
  c.fillStyle=desktopWhite()?'#263442':'#ffffff';c.fillText(price.toFixed(digits),axisX,yTick+4);
  lastY=yTick;
 }
 c.restore();
}

const ctx=bottom.ctx,rs=OscSettings.rsi,ms=OscSettings.ma;
// Mobile RSI grid: share the price chart's X coordinates and use RSI's own 0–100 scale.
// Plot bounds come from the measured canvas, so resizing the RSI pane redraws the grid.
if(document.documentElement.classList.contains('cx-mobile-chart') && bottom.width>right+left && bottom.height>43){
 // Match the grid edges to the actual RSI 100 and 0 scale coordinates.
 // In particular the bottom border must follow RSI 0, not the old 28px inset.
 const gridBottom=bottom.height-1;
 const gridRight=bottom.width-right;
 const gridLeft=left;
 const gridTop=0;
 ctx.save();
 ctx.strokeStyle=desktopWhite()?'#D5DDE5':'#454B54';ctx.lineWidth=desktopWhite()?.6:1;ctx.setLineDash(desktopWhite()?[]:[4,4]);
 for(let i=0;i<11;i++){
  const px=Math.round(gridLeft+(gridRight-gridLeft)*i/10)+.5;
  ctx.beginPath();ctx.moveTo(px,gridTop);ctx.lineTo(px,gridBottom);ctx.stroke();
 }
 ctx.setLineDash([]);
 // A solid bottom edge closes the RSI plot directly above the shared time axis.
 ctx.strokeStyle=desktopWhite()?'#D5DDE5':'rgba(255,255,255,.55)';ctx.lineWidth=1;
 ctx.beginPath();ctx.moveTo(gridLeft,gridBottom+.5);ctx.lineTo(gridRight,gridBottom+.5);ctx.stroke();
 ctx.restore();
}
if(rs.background&&!document.documentElement.classList.contains('cx-mobile-chart')){ctx.save();ctx.fillStyle=rs.fill;ctx.globalAlpha=rs.opacity/100;ctx.fillRect(left,ry(rs.upper),bottom.width-right-left,ry(rs.lower)-ry(rs.upper));ctx.restore();}const levels=rs.levels?[...new Set([0,rs.lower,50,rs.upper,100])]:[0,50,100];levels.forEach(value=>{const major=value===rs.lower||value===rs.upper;ctx.strokeStyle=document.documentElement.classList.contains('cx-mobile-chart')?(major?rs.levelColor:desktopWhite()?'#D5DDE5':'#454B54'):(major?rs.levelColor:'#303144');ctx.lineWidth=document.documentElement.classList.contains('cx-mobile-chart')?1:(major?1.4:.6);ctx.setLineDash(document.documentElement.classList.contains('cx-mobile-chart')?[4,4]:(major?[7,4]:[3,4]));ctx.beginPath();ctx.moveTo(left,ry(value));ctx.lineTo(bottom.width-right,ry(value));ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=major?'#e4edff':'#8191a6';ctx.font=major?'bold 12px system-ui':'10px system-ui';ctx.fillText(value,bottom.width-right+10,document.documentElement.classList.contains('cx-mobile-chart')?Math.max(15,Math.min(bottom.height-9,ry(value)+3)):ry(value)+3);});if($('rsiOn').checked&&rs.show)line(bottom,rsi,rs.color,ry,rs);if($('rsiOn').checked&&ms.show)line(bottom,ma,ms.color,ry,ms);[[rsi,rs,'rsiOn'],[ma,ms,'maOn']].forEach(([values,settings,id])=>{const v=values[oscEnd-1];if(!settings.labels||!settings.show||!(id==='maOn'?$('rsiOn').checked:$(id).checked)||!Number.isFinite(v))return;const py=ry(v);ctx.fillStyle='#17202b';ctx.fillRect(bottom.width-right+1,py-9,right-3,18);ctx.strokeStyle=settings.color;ctx.strokeRect(bottom.width-right+1,py-9,right-3,18);ctx.fillStyle='#fff';ctx.font='bold 11px system-ui';ctx.fillText(v.toFixed(settings.precision==='default'?2:Number(settings.precision)),bottom.width-right+5,py+4);});
if(visible.length){
 const mobileAxis=document.documentElement.classList.contains('cx-mobile-chart');
 const axis=document.getElementById('cxMobileRsiTimeAxis');
 if(axis){axis.hidden=!mobileAxis;if(mobileAxis){
   axis.replaceChildren();
   for(let i=0;i<5;i++){
     const index=Math.min(visible.length-1,Math.round((visible.length-1)*i/4));
     const label=document.createElement('span');
     label.textContent=['1day','1week','1month'].includes(frame)?visible[index].date.slice(0,10):new Date(visible[index].time).toISOString().slice(11,16);
     label.style.left=`${Math.max(7,Math.min(88,(x(index)/top.width)*100))}%`;
     axis.append(label);
   }
 }}
 if(!mobileAxis){for(let i=0;i<5;i++){const index=Math.min(visible.length-1,Math.round((visible.length-1)*i/4));top.ctx.fillStyle='#738ba2';top.ctx.font='10px system-ui';top.ctx.fillText(['1day','1week','1month'].includes(frame)?visible[index].date.slice(0,10):new Date(visible[index].time).toISOString().slice(11,16),Math.min(x(index),top.width-right-45),top.height-8);}}
}
// Confirmed server positions only; never draw a draft or pending order.
if(window.CortexaPositionLines){const c=top.ctx,rows=window.CortexaPositionLines(markets[selected].symbol);c.save();c.beginPath();c.rect(left,15,top.width-right-left,top.height-15-priceBottomInset());c.clip();for(const p of rows){const py=y(p.price);if(!Number.isFinite(py)||py<15||py>top.height-priceBottomInset())continue;const color=p.side==='buy'?'#42D7A0':'#D8757E';c.strokeStyle=color;c.fillStyle=color;c.lineWidth=1;c.setLineDash(mobileOpeningView()?[3,3]:[]);c.beginPath();c.moveTo(left,py);c.lineTo(top.width-right,py);c.stroke();c.setLineDash([]);c.font='600 11px system-ui';c.textAlign='left';c.textBaseline='alphabetic';const label=(mobileOpeningView()?'':'DEMO ')+p.side.toUpperCase()+' '; c.fillText(label,left+3,py-4);let tx=left+3+c.measureText(label).width;c.fillStyle='#fff';const size=p.volume.toFixed(2)+' ';c.fillText(size,tx,py-4);tx+=c.measureText(size).width;if(p.pnl!=null){c.fillStyle=p.pnl>=0?'#42D7A0':'#D8757E';const amount=(p.pnl<0?'-':'+')+(p.currency==='USD'?'$':p.currency?p.currency+' ':'')+Math.abs(p.pnl).toFixed(2)+(p.indicative?' ~':'');c.fillText(amount,tx,py-4);}}c.restore();}
const displayedCrosshair=mobileCrosshairEnabled&&document.documentElement.classList.contains('cx-mobile-chart')?mobileCrosshairPosition:crosshair;
if(displayedCrosshair&&!dragging&&!mobilePinchActive){const chart=displayedCrosshair.pane==='rsi'?bottom:top;
 const minimum=displayedCrosshair.pane==='rsi'?verticalScales.rsi.center-50/verticalScales.rsi.factor:low;
 const maximum=displayedCrosshair.pane==='rsi'?verticalScales.rsi.center+50/verticalScales.rsi.factor:high;
 const timeLabel=crosshairTimeLabel(data,paneView(displayedCrosshair.pane),displayedCrosshair.x,chart.width);
 drawCrosshair(chart,displayedCrosshair,minimum,maximum,displayedCrosshair.pane==='rsi'?2:3,timeLabel);
}
 drawMobileGridBridge();
 window.CortexaRedrawDrawings?.();
}
function crosshairTimeLabel(data,view,pointerX,width){
 // Match the candle bucket used by pointer hover, including each pane's own pan/zoom.
 const plotWidth=width-79;
 if(!data.length||plotWidth<=0||pointerX<15||pointerX>width-64)return '';
 const index=Math.floor(data.length-view.count-view.offset+(pointerX-15)/plotWidth*view.count);
 const time=data[index]?.time;
 if(!Number.isFinite(time))return '';
 const date=new Date(time);
 if(!Number.isFinite(date.getTime()))return '';
 // The chart's existing time axis is UTC; keep this label in that same timezone.
 return date.toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'})+' · '+date.toLocaleTimeString('en-GB',{timeZone:'UTC',hour:'2-digit',minute:'2-digit',hour12:false})+' UTC';
}
function drawCrosshair(chart,point,minimum,maximum,digits,timeLabel){
 const {ctx,width,height}=chart,left=15,right=width-78,top=15,bottom=height-28;
 if(point.x<left||point.x>right||point.y<top||point.y>bottom)return;
 ctx.save();ctx.strokeStyle=desktopWhite()?'#87929d':'rgba(255,255,255,0.55)';ctx.lineWidth=.75;ctx.lineCap='butt';ctx.setLineDash([5,4]);
 ctx.beginPath();ctx.moveTo(point.x,top);ctx.lineTo(point.x,bottom);ctx.moveTo(left,point.y);ctx.lineTo(right,point.y);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
 const value=maximum-(point.y-top)/(bottom-top)*(maximum-minimum),labelY=Math.max(top+10,Math.min(bottom-10,point.y));
 ctx.fillStyle=desktopWhite()?'#edf2f7':'#263342';ctx.fillRect(right+1,labelY-10,76,20);ctx.strokeStyle=desktopWhite()?'#87929d':'#ffffff';ctx.lineWidth=1;ctx.strokeRect(right+1,labelY-10,76,20);ctx.fillStyle=desktopWhite()?'#263442':'#ffffff';ctx.font='bold 12px system-ui';ctx.fillText(chart.isOscillator?value.toFixed(digits):desktopPrice(value,digits),right+5,labelY+4);
 if(timeLabel){
  ctx.font='600 11px system-ui';
  const labelWidth=Math.min(right-left,ctx.measureText(timeLabel).width+18),labelHeight=22;
  const labelX=Math.max(left,Math.min(right-labelWidth,point.x-labelWidth/2)),labelTop=height-labelHeight-2;
  ctx.fillStyle=desktopWhite()?'#edf2f7':'#263342';ctx.fillRect(labelX,labelTop,labelWidth,labelHeight);
  ctx.strokeStyle='#aebdce';ctx.strokeRect(labelX+.5,labelTop+.5,labelWidth-1,labelHeight-1);
  ctx.fillStyle=desktopWhite()?'#263442':'#ffffff';ctx.textAlign='center';ctx.textBaseline='middle';
  ctx.fillText(timeLabel,labelX+labelWidth/2,labelTop+labelHeight/2,labelWidth-10);
 }
 ctx.restore();
}
function paneView(pane){return pane==='rsi'?oscView:{count,offset};}
function setPaneView(pane,view){if(pane==='rsi')Object.assign(oscView,view);else{count=view.count;offset=view.offset;}}
// Center-anchored horizontal zoom. The renderer uses start = length - count - offset.
// Preserve the same center candle index, including fractional centers.
function zoom(factor,pane='price',verticalStep=1){
 clearWheelFlower();
 const previousBounds=pane==='price'?{...currentPriceBounds}:null;
 const view=paneView(pane),oldCount=view.count,oldOffset=view.offset;
 const nextCount=Math.max(20,Math.min(Math.max(500,bars().length+50),Math.round(oldCount*factor)));
 if(nextCount===oldCount)return false;
 const centerIndex=bars().length-oldOffset-oldCount/2;
 const nextOffset=bars().length-centerIndex-nextCount/2;
 setPaneView(pane,{count:nextCount,offset:nextOffset});
 // Horizontal zoom must not reset or change the vertical price viewport.
 hover=-1;crosshair=null;
 // Preserve the price viewport for this render only. Subsequent pan/feed redraws auto-scale.
 if(pane==='price' && previousBounds?.span>0 && verticalScales.price.center===null){
   zoomPriceOverride=previousBounds;
   try{draw();}finally{zoomPriceOverride=null;}
 }else draw();
 return true;
}
window.ChartZoom={change(direction,pane='price'){
 // In multi-chart layouts the toolbar belongs to the parent; delegate to active iframe.
 if(window.ChartLayouts?.multiple){const child=window.ChartLayouts.chartWindow();return child?.ChartPaneAPI?.zoom?.(direction)??false;}
 return zoom(direction==='in'?.8:direction==='out'?1.25:Number(direction),pane);
}};
$('panLeft').onclick=()=>{zoomPriceOverride=null;offset=Math.max(-count+20,offset-Math.round(count*.15));hover=-1;crosshair=null;draw();};$('panRight').onclick=()=>{zoomPriceOverride=null;offset=Math.min(Math.max(0,bars().length-20),offset+Math.round(count*.15));hover=-1;crosshair=null;draw();};
// Coalesce pointer updates: one chart render for the newest pointer event per frame.
let pointerFrame=0;
const schedulePointerDraw=()=>{if(pointerFrame)return;pointerFrame=requestAnimationFrame(()=>{pointerFrame=0;draw(true);});};
$('zoomIn').onclick=()=>window.ChartZoom.change('in');$('zoomOut').onclick=()=>window.ChartZoom.change('out');$('reset').onclick=()=>{clearWheelFlower();zoomPriceOverride=null;verticalScales.price={factor:1,center:null};count=defaultCandleCount();offset=-Math.round(count*.05);if(mobileOpeningView())Object.assign(oscView,{count,offset});hover=-1;crosshair=null;draw();};let dragging=null;
for(const canvas of [$('priceChart'),$('rsiChart')]){
 const pane=canvas.id==='priceChart'?'price':'rsi';
 const inAxis=event=>event.clientX-canvas.getBoundingClientRect().left>=canvas.getBoundingClientRect().width-64;
 canvas.onwheel=event=>{event.preventDefault();
  if(inAxis(event)){clearWheelFlower();const scale=verticalScales[pane];scale.factor=Math.max(.2,Math.min(12,scale.factor*Math.exp(-event.deltaY*.002)));draw();return;}
  // Wheel navigates time; +/- toolbar alone changes candle width.
  const view=paneView(pane),maxOffset=Math.max(0,bars().length-20),minOffset=-view.count+20;
  const wheelUnits=event.deltaMode===1?event.deltaY*16:event.deltaMode===2?event.deltaY*canvas.clientHeight:event.deltaY;
  const step=Math.max(1,Math.round(view.count*.08));
  const next=Math.max(minOffset,Math.min(maxOffset,view.offset+(wheelUnits>0?step:-step)));
  if(next===view.offset)return;
  const previousOffset=view.offset;
  view.offset=next;setPaneView(pane,view);
  zoomPriceOverride=null;hover=-1;crosshair=null;
  // Vertical flower direction reversed per latest user test feedback.
  // Keep the existing horizontal wheel movement unchanged.
  // Anchor the original center/span once, then use the distance from that
  // anchor; reversing the wheel returns EXACTLY to the original price span.
  if(pane==='price'){
   if(!wheelFlowerBase || wheelFlowerBase.market!==key() || wheelFlowerBase.count!==view.count){
    wheelFlowerBase={market:key(),count:view.count,offset:previousOffset,
      center:currentPriceBounds.center,span:currentPriceBounds.span};
   }
   const progress=Math.max(0,(wheelFlowerBase.offset-next)/view.count);
   const expansion=Math.exp(Math.min(Math.log(6),progress*2.0));
   wheelFlowerSpan=wheelFlowerBase.span/expansion;
   verticalScales.price.center=wheelFlowerBase.center;
  }
  draw();
 };
 canvas.ondblclick=event=>{if(mobileOpeningView())return;clearWheelFlower();verticalScales[pane]={factor:pane==='rsi'?2:1,center:pane==='rsi'?50:null};if(!inAxis(event)){const n=defaultCandleCount();setPaneView(pane,{count:n,offset:-Math.round(n*.05)});}hover=-1;crosshair=null;draw();};
 canvas.onpointerdown=event=>{if(event.button!==0)return;if(event.pointerType==='touch'&&mobilePinchActive)return;if(event.pointerType==='touch'&&document.documentElement.classList.contains('cx-mobile-chart')&&mobileCrosshairEnabled){event.preventDefault();const r=canvas.getBoundingClientRect();mobileCrosshairPosition={pane,x:event.clientX-r.left,y:event.clientY-r.top};hover=-1;schedulePointerDraw();return;}event.preventDefault();clearWheelFlower();zoomPriceOverride=null;const view=paneView(pane);dragging={pointerId:event.pointerId,kind:inAxis(event)?'scale':'pan',x:event.clientX,y:event.clientY,offset:view.offset,count:view.count,touch:event.pointerType==='touch'&&mobileOpeningView(),direction:null,factor:verticalScales[pane].factor,center:pane==='price'?currentPriceBounds.center:verticalScales.rsi.center,span:pane==='price'?currentPriceBounds.span:100/verticalScales.rsi.factor,manualAtStart:pane==='price'&&verticalScales.price.center!==null,pane};if(dragging.kind==='scale'&&pane==='price'&&verticalScales.price.center===null)verticalScales.price.center=currentPriceBounds.center;canvas.setPointerCapture(event.pointerId);};
 const releaseDrag=event=>{if(!dragging||dragging.pointerId!==event.pointerId)return;dragging=null;if(canvas.hasPointerCapture?.(event.pointerId))canvas.releasePointerCapture(event.pointerId);schedulePointerDraw();};
 canvas.onpointerup=releaseDrag;canvas.onpointercancel=releaseDrag;canvas.onlostpointercapture=event=>{if(dragging?.pointerId===event.pointerId){dragging=null;schedulePointerDraw();}};
 canvas.onpointermove=event=>{if(event.pointerType==='touch'&&mobilePinchActive)return;if(event.pointerType==='touch'&&document.documentElement.classList.contains('cx-mobile-chart')&&mobileCrosshairEnabled){const r=canvas.getBoundingClientRect();mobileCrosshairPosition={pane,x:event.clientX-r.left,y:event.clientY-r.top};hover=-1;schedulePointerDraw();return;}if(dragging&&dragging.pointerId!==event.pointerId)return;const rect=canvas.getBoundingClientRect(),view=paneView(pane),viewStart=bars().length-view.count-view.offset,first=Math.max(0,Math.floor(viewStart)),last=Math.min(bars().length,Math.ceil(viewStart+view.count));hoverPane=pane;canvas.style.cursor=inAxis(event)?'ns-resize':dragging?'grabbing':'crosshair';if(dragging?.pane===pane){if(dragging.kind==='scale')verticalScales[pane].factor=Math.max(.2,Math.min(12,dragging.factor*Math.exp((dragging.y-event.clientY)/160)));else{if(dragging.touch&&!dragging.direction&&Math.hypot(event.clientX-dragging.x,event.clientY-dragging.y)>4)dragging.direction=Math.abs(event.clientX-dragging.x)>=Math.abs(event.clientY-dragging.y)?'horizontal':'vertical';view.offset=Math.max(-view.count+20,Math.min(Math.max(0,bars().length-20),dragging.offset+(dragging.touch?(event.clientX-dragging.x)/Math.max(1,rect.width-79)*dragging.count:Math.round((event.clientX-dragging.x)/Math.max(1,rect.width-79)*dragging.count))));if(!dragging.touch||dragging.direction!=='vertical'){setPaneView(pane,view);if(dragging.touch&&pane==='price')Object.assign(oscView,view);}if(pane==='price' && (!dragging.touch||dragging.direction==='vertical') && Math.abs(event.clientY-dragging.y)>3){verticalScales.price.center=dragging.center+(event.clientY-dragging.y)/Math.max(1,rect.height-15-priceBottomInset())*dragging.span;}}hover=-1;crosshair=null;}else{hover=inAxis(event)?-1:Math.floor(viewStart+(event.clientX-rect.left-15)/Math.max(1,rect.width-79)*view.count)-first;if(hover<0||hover>=last-first)hover=-1;crosshair=null;const px=event.clientX-rect.left,py=event.clientY-rect.top;if((event.pointerType!=='touch'||mobileCrosshairEnabled)&&px>=15&&px<=rect.width-64&&py>=15&&py<=rect.height-28)crosshair={pane,x:px,y:py};}schedulePointerDraw();};
 canvas.onpointerleave=()=>{if(dragging)return;hover=-1;crosshair=null;schedulePointerDraw();};
}
document.querySelectorAll('[data-frame]').forEach(button=>button.onclick=()=>{document.querySelectorAll('[data-range]').forEach(b=>b.classList.remove('active'));selectFrame(button.dataset.frame);});['bbOn','vwapOn','rsiOn','maOn','tramaOn','engineOn','priceOn'].forEach(id=>$(id).onchange=draw);
$('candlesStyle').onclick=()=>{setChartStyle('candles');if(entry()?.reference)showFeedNotice('Candlesticks need open, high, low and close history. This feed supplies a single daily reference price. Connect a candle feed through Indicators → Manage data feed.');draw();};$('ohlcStyle').onclick=()=>{setChartStyle('ohlc');draw();};$('lineStyle').onclick=()=>{setChartStyle('line');$('chartNotice').hidden=true;draw();};
$('connect').onclick=$('emptyConnect').onclick=()=>$('dataDialog').showModal();$('loadFeed').onclick=()=>{const value=$('apiKey').value.trim();if(!value){$('feedError').textContent='Enter your Twelve Data key to connect.';return;}apiKey=value;$('apiKey').value='';loadFeed();};$('disconnect').onclick=()=>{apiKey='';requestId++;$('apiKey').value='';$('feedError').textContent='Custom feed disconnected. Automatic daily history is available.';render();};$('refresh').onclick=()=>{nativeHistoryBlockedUntil=0;loadFeed();};$('manageFeeds').onclick=()=>{$('settingsDialog').close();$('dataDialog').showModal();};
$('settings').onclick=()=>{Object.entries(config).forEach(([id,value])=>$(id).value=value);$('settingsDialog').showModal();};$('closeSettings').onclick=()=>$('settingsDialog').close();$('settingsForm').onsubmit=event=>{event.preventDefault();readEngineSettings();config={bbPeriod:Number($('bbPeriod').value),bbMult:Number($('bbMult').value),rsiPeriod:Number($('rsiPeriod').value),maPeriod:Number($('maPeriod').value),vwapAnchor:$('vwapAnchor').value};try{ChartStorage.setItem('custom-market-settings-v2',JSON.stringify(config));}catch{}$('settingsDialog').close();render();};
function parseCSV(text){const rows=[];let row=[],field='',quoted=false;for(let i=0;i<text.length;i++){const char=text[i];if(char==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(char===','&&!quoted){row.push(field.trim());field='';}else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&text[i+1]==='\n')i++;row.push(field.trim());if(row.some(Boolean))rows.push(row);row=[];field='';}else field+=char;}if(quoted)throw Error('CSV has an unclosed quoted field.');row.push(field.trim());if(row.some(Boolean))rows.push(row);const headers=(rows.shift()||[]).map(v=>v.replace(/^\uFEFF/,'').toLowerCase());if(!['date','open','high','low','close'].every(h=>headers.includes(h)))throw Error('CSV needs date, open, high, low, close headers.');return rows.map(values=>Object.fromEntries(headers.map((h,i)=>[h,values[i]??''])));}
$('csv').onchange=async event=>{const file=event.target.files[0];if(!file)return;const targetKey=key();try{if(file.size>5*1024*1024)throw Error('Please import a CSV under 5 MB.');const imported=normalize(parseCSV(await file.text()));requestId++;cache.set(targetKey,{bars:imported,source:'Imported CSV'});offset=-Math.round(count*.05);hover=-1;crosshair=null;$('importError').textContent='';$('dataDialog').close();render();}catch(error){$('importError').textContent=error.message;}finally{event.target.value='';}};

async function loadPublic(index){
  if(frame!=='1day' && index===selected){$('dataStatus').textContent='Intraday candles need a custom feed. Choose Data sources or return to 1D.';return;}
  const market=markets[index],target=market.symbol+'|1day';
  if(index===selected)$('dataStatus').textContent='Loading '+market.symbol+' daily history…';
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),20000);
  try{
    let values,source;
    if(market.category==='PRECIOUS METAL'){
      const response=await fetch('https://standardbullion.com/api/v1/market/history?metal='+market.symbol.slice(0,3)+'&range=1y',{signal:controller.signal});
      if(!response.ok)throw Error('Metals history provider returned '+response.status);
      const json=await response.json();
      if(json.metal!==market.symbol.slice(0,3)||!Array.isArray(json.points))throw Error('Unexpected metals history response.');
      values=json.points.map(point=>({date:point.t,open:point.price,high:point.price,low:point.price,close:point.price}));source='Standard Bullion · daily dealer prices';
    }else{
      const since=new Date();since.setUTCFullYear(since.getUTCFullYear()-1);
      const response=await fetch('https://api.frankfurter.dev/v1/'+since.toISOString().slice(0,10)+'..?base='+market.symbol.slice(0,3)+'&symbols=JPY',{signal:controller.signal});
      if(!response.ok)throw Error('FX history provider returned '+response.status);
      const json=await response.json();if(json.base!==market.symbol.slice(0,3)||!json.rates)throw Error('Unexpected FX history response.');
      values=Object.entries(json.rates).map(([date,rates])=>({date,open:rates.JPY,high:rates.JPY,low:rates.JPY,close:rates.JPY}));source='Frankfurter · daily central-bank reference rates';
    }
    if(!cache.has(target)||cache.get(target).reference){cache.set(target,{bars:normalize(values),source,reference:true});}render();
  }catch(error){if(index===selected){$('dataStatus').textContent=(entry()?'Showing previous history · ':'')+'History unavailable · '+(error.name==='AbortError'?'Request timed out. Try Refresh.':error.message);$('feedState').textContent='○ Provider unavailable';}}
  finally{clearTimeout(timer);}
}
async function loadAllPublic(){await Promise.allSettled(markets.map((_,index)=>loadPublic(index)));}



function showFeedNotice(message){
  $('chartNotice').textContent=message;
  $('chartNotice').hidden=false;
}
const nativePending=new Map();
function fetchNativeHistory(symbol,interval){
  const k=symbol+'|'+interval;
  if(nativePending.has(k))return nativePending.get(k);
  const task=requestNativeHistory(symbol,interval).finally(()=>nativePending.delete(k));
  nativePending.set(k,task);return task;
}
function aggregateChartBars(source,interval){
 const groups=new Map();
 for(const bar of source){const d=new Date(bar.time);let start,end;
  if(interval==='2h'){start=Math.floor(bar.time/7200000)*7200000;end=start+7200000;}
  else if(interval==='1week'){start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()-((d.getUTCDay()+6)%7));end=start+604800000;}
  else {start=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1);end=Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,1);}
  const prior=groups.get(start);
  if(!prior)groups.set(start,{...bar,time:start,date:new Date(start).toISOString(),endTime:end,partial:end>Date.now()});
  else{prior.high=Math.max(prior.high,bar.high);prior.low=Math.min(prior.low,bar.low);prior.close=bar.close;prior.volume=Number.isFinite(prior.volume)&&Number.isFinite(bar.volume)?prior.volume+bar.volume:null;}
 }
 return [...groups.values()].sort((a,b)=>a.time-b.time).slice(1);
}
async function requestNativeHistory(symbol,interval){
 if(['2h','1week','1month'].includes(interval)){
  const base=interval==='2h'?'1h':'1day';let source=cache.get(symbol+'|'+base);
  if(!source||source.reference||Date.now()-source.fetchedAt>300000){source=await fetchNativeHistory(symbol,base);cache.set(symbol+'|'+base,source);}
  const aggregated=aggregateChartBars(source.bars,interval);if(!aggregated.length)throw Error('Not enough history to build this interval.');
  return {...source,bars:aggregated,source:source.source+' · aggregated '+interval,derived:true};
 }

  if(Date.now()<nativeHistoryBlockedUntil)throw new Error('Live feed is temporarily paused after an access or quota error. Cached charts remain available.');
  const providerInterval={'1min':'1m','5min':'5m','15min':'15m','30min':'30m','1h':'1h','4h':'4h','1day':'1d'}[interval];
  let response,json;
  try{response=await fetch('https://biquote.io/api/'+symbol.replace('/','')+'/ohlc?'+new URLSearchParams({interval:providerInterval,limit:'1000'}),{signal:AbortSignal.timeout(25000),credentials:'omit'});json=await response.json();}
  catch{response=await fetch('/charts/app/api/candles?'+new URLSearchParams({symbol,interval}),{signal:AbortSignal.timeout(30000)});if(!response.ok)throw Error('Candle feed unavailable (HTTP '+response.status+')');json=await response.json();}
  if(!response.ok){nativeHistoryBlockedUntil=Date.now()+Math.max(60,Number(response.headers.get('Retry-After'))||60)*1000;throw new Error(json.error||json.message||'Candle feed unavailable');}
  let values;
  if(json.symbol===symbol.replace('/','')&&Array.isArray(json.bars))values=json.bars.map(b=>({date:b.openTime,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.tickVolume??(b.volume>0?b.volume:null)}));
  else if(json.symbol===symbol&&json.interval===interval&&Array.isArray(json.values))values=json.values;
  else throw new Error('Unexpected candle response');
  const prior=cache.get(symbol+'|'+interval);const latest=normalize(values);let historyBars=latest;
  if(interval==='1min'&&prior?.provider==='biquote'){const cutoff=Date.now()-2*86400000,map=new Map(prior.bars.filter(b=>b.time>=cutoff).map(b=>[b.time,b]));latest.forEach(b=>map.set(b.time,b));historyBars=[...map.values()].sort((a,b)=>a.time-b.time);}
  const history={bars:historyBars,source:'biquote · MT5 OHLC · tick-volume weighted',provider:'biquote',volumeType:'tick',fetchedAt:Date.now(),refreshAfter:interval==='1min'?60:interval==='5min'?120:300};saveHistoryBackup(symbol+'|'+interval,history);return history;
}
async function selectFrame(next){
  if(next===frame)return;
  const id=++requestId,symbol=markets[selected].symbol,button=document.querySelector('[data-frame="'+next+'"]');
  const existing=cache.get(symbol+'|'+next);
  if(existing){frame=next;count=defaultCandleCount();clearWheelFlower();verticalScales.price={factor:1,center:null};offset=-Math.round(count*.05);if(mobileOpeningView())Object.assign(oscView,{count,offset});hover=-1;crosshair=null;$('chartNotice').hidden=true;render();return;}
  button?.classList.add('loading');button?.setAttribute('aria-busy','true');
  try{
    const native=await fetchNativeHistory(symbol,next);
    if(id!==requestId||symbol!==markets[selected].symbol)return;
    cache.set(symbol+'|'+next,native);replayRecentTick(symbol);frame=next;count=defaultCandleCount();clearWheelFlower();verticalScales.price={factor:1,center:null};offset=-Math.round(count*.05);if(mobileOpeningView())Object.assign(oscView,{count,offset});hover=-1;crosshair=null;$('chartNotice').hidden=true;render();loadNativeMTF();
  }catch(error){
    if(id!==requestId)return;
    if(apiKey){frame=next;render();loadFeed();}
    else showFeedNotice(error.name==='TimeoutError'||error.name==='AbortError'?'One-minute history is taking longer to load. Press Refresh to retry.':error.message);
  }finally{button?.classList.remove('loading');button?.removeAttribute('aria-busy');}
}
function updateFramesFromMinutes(symbol) {
  const minuteEntry = cache.get(symbol+'|1min');
  if (!minuteEntry || minuteEntry.reference) return;
  for (const timeframe of ['5min','15min','30min','1h','4h']) {
    const existing = cache.get(symbol+'|'+timeframe);
    if (!existing || existing.reference) continue;
    const duration = Heisenberg.durations[timeframe];
    const groups = new Map();
    minuteEntry.bars.forEach(bar => {
      const start = Math.floor(bar.time/duration)*duration;
      if (!groups.has(start)) groups.set(start,[]);
      groups.get(start).push(bar);
    });
    const combined = new Map(existing.bars.map(bar => [bar.time,bar]));
    let replacements = 0;
    groups.forEach((group,start) => {
      const complete = start+duration<=Date.now();
      if (group[0].time!==start || (complete && group.length!==duration/60000)) return;
      if (group.some((bar,index)=>bar.time!==start+index*60000 || !Number.isFinite(bar.volume))) return;
      combined.set(start,{
        time:start,date:new Date(start).toISOString(),open:group[0].open,
        high:Math.max(...group.map(bar=>bar.high)),low:Math.min(...group.map(bar=>bar.low)),
        close:group.at(-1).close,volume:group.reduce((sum,bar)=>sum+bar.volume,0)
      });
      replacements++;
    });
    if (replacements) cache.set(symbol+'|'+timeframe,{
      ...existing,bars:[...combined.values()].sort((a,b)=>a.time-b.time).slice(-1000),
      fetchedAt:minuteEntry.fetchedAt,source:'Live feed · '+timeframe+' candles updated from M1'
    });
  }
}

async function loadNativeMTF(){
  if(nativeLoadRunning||apiKey||Date.now()<nativeHistoryBlockedUntil)return;
  nativeLoadRunning=true;
  const symbol=markets[selected].symbol;
  try{
    for(const tf of ['1min','5min','15min','30min','1h','4h']){
      if(symbol!==markets[selected].symbol)return;
      const existing=cache.get(symbol+'|'+tf);
      if(existing&&!existing.reference&&Date.now()-existing.fetchedAt<(existing.refreshAfter||60)*1000)continue;
      let native;
      try{native=await fetchNativeHistory(symbol,tf);}catch(error){$('engineStatus').textContent='Retrying missing timeframe on next refresh';continue;}
      if(symbol!==markets[selected].symbol)return;
      cache.set(symbol+'|'+tf,native);replayRecentTick(symbol);render();
    }
    render();
  }catch(error){$('engineStatus').textContent='Candle feed unavailable · check Live feed access';}
  finally{nativeLoadRunning=false;}
}

function updateTabTitle() {
  const market=markets[selected], quote=liveQuotes.get(market.symbol);
  const title=market.name+(Number.isFinite(quote?.price)?' '+format(quote.price):'');
  if(document.title!==title)document.title=title;
}
function updateLiveQuoteLabels() {
  updateTabTitle();const ticker=$('cxActiveQuote'),q=liveQuotes.get(markets[selected].symbol);if(ticker){const d=q&&dayChange(q.price,q.dayDiffPercent);ticker.firstChild.textContent=q?format(q.price,markets[selected].symbol):'—';const direction=q?.direction||0;ticker.firstChild.classList.toggle('quote-up',direction>0);ticker.firstChild.classList.toggle('quote-down',direction<0);ticker.firstChild.style.setProperty('color',direction>0?'#49e4a1':direction<0?'#ff5b70':'#e8eef8','important');ticker.lastChild.textContent=d?(d.amount>=0?'+':'')+d.amount.toFixed(3)+' ('+d.percent.toFixed(2)+'%)':'—';ticker.lastChild.style.color=d&&d.amount>=0?'#48d6a0':'#ef7183';}
  const buttons = document.querySelectorAll('#markets .market-select');
  buttons.forEach((button, index) => {
    const quote = liveQuotes.get(markets[index].symbol);
    if (!quote) return;
    const stale = Date.now() - quote.timestamp > 120000 || Date.now() - quote.receivedAt > 90000;
    const price = button.querySelector('.market-price');
    const status = button.querySelector('.market-quote-status');
    price.textContent = format(quote.price,markets[index].symbol);
    button.classList.toggle('quote-stale', stale);
    button.classList.toggle('price-up', quote.direction > 0);
    button.classList.toggle('price-down', quote.direction < 0);
    const day=dayChange(quote.price,quote.dayDiffPercent);
    status.classList.toggle('day-up',!!day&&day.amount>0);status.classList.toggle('day-down',!!day&&day.amount<0);
    status.textContent=day?((day.amount>=0?'+':'−')+Math.abs(day.amount).toFixed(3)+' ('+(day.percent>=0?'+':'−')+Math.abs(day.percent).toFixed(2)+'%)'):'Day change —';
    status.title=(day?'Change from the feed’s daily opening price, in '+(markets[index].symbol.includes('/')?markets[index].symbol.slice(-3):'price units')+'. ':'Daily change unavailable. ')+(stale?'Stale quote. ':'')+'Quote at '+new Date(quote.timestamp).toISOString();
    button.title = quote.source + ' · ' + new Date(quote.timestamp).toISOString();
  });
  notifyOneClickQuote();
  const quote = liveQuotes.get(markets[selected].symbol);
  if (quote) {
    $('lastPrice').textContent = format(quote.price);
    $('lastPrice').className = quote.direction > 0 ? 'quote-up' : quote.direction < 0 ? 'quote-down' : '';
    const stale = Date.now() - quote.timestamp > 120000 || Date.now() - quote.receivedAt > 90000;
    $('change').textContent = (stale ? 'Last quote · ' : 'Current quote · ') + new Date(quote.timestamp).toLocaleTimeString('en-GB', {timeZone:'UTC', hour12:false}) + ' UTC';
  }
}
async function pollQuotes() {
  if(window.ChartEmbed)return;
  if (quoteRequestRunning || (typeof LiveStream!=='undefined'&&LiveStream.fresh(markets[selected].symbol))) return;
  quoteRequestRunning = true;
  try {
    let response;
    try {
      const url=new URL('https://biquote.io/api/latest');markets.forEach(m=>url.searchParams.append('symbols',m.symbol.replace('/','')));
      const direct=await fetch(url,{signal:AbortSignal.timeout(8000),cache:'no-store',credentials:'omit'});
      if(!direct.ok)throw Error('Direct quote unavailable');const raw=await direct.json();
      const rows=Array.isArray(raw)?raw:raw.ticks||raw.data||Object.values(raw);
      const quotes=rows.flatMap(q=>{const market=markets.find(m=>m.symbol.replace('/','')===q.symbol),bid=Number(q.bid),ask=Number(q.ask),timestamp=Date.parse(q.timestamp);return market&&bid>0&&ask>=bid&&Number.isFinite(timestamp)?[{symbol:market.symbol,bid,ask,price:(bid+ask)/2,timestamp,source:'biquote · live midpoint backup',dayDiffPercent:q.dayDiffPercent}]:[];});
      if(!quotes.length)throw Error('No quotes');response={ok:true,json:async()=>({quotes})};
    }catch{response=await fetch('/charts/app/api/quotes?'+new URLSearchParams(markets.map(m=>['symbol',m.symbol])),{signal:AbortSignal.timeout(10000),cache:'no-store'});}
    if (!response.ok){if(response.status===429){nativeHistoryBlockedUntil=Date.now()+Math.max(60,Number(response.headers.get('Retry-After'))||60)*1000;showFeedNotice('Live feed request/quota limit reached. Live data is paused. Saved candles, if available, remain visible.');}throw new Error('Quote connection unavailable');}
    const result = await response.json();
    if (!Array.isArray(result.quotes)) throw new Error('Invalid quote response');
    result.quotes.forEach(quote => {
      if (!markets.some(market => market.symbol === quote.symbol) || !Number.isFinite(quote.price) || quote.price <= 0 || !Number.isFinite(quote.timestamp)) return;
      const previous = liveQuotes.get(quote.symbol);
      if (previous && quote.timestamp < previous.timestamp) return;
      const direction = previous ? Math.sign(quote.price - previous.price) : 0;
      liveQuotes.set(quote.symbol, {...quote, receivedAt:Date.now(), direction:direction || previous?.direction || 0});
      if(Number.isFinite(quote.bid)&&Number.isFinite(quote.ask))updateStreamCandles(quote.symbol,{bid:quote.bid,ask:quote.ask,timestamp:new Date(quote.timestamp).toISOString()});
      const button = document.querySelectorAll('#markets .market-select')[markets.findIndex(market => market.symbol === quote.symbol)];
      if (direction) {
        button.classList.remove('flash-up','flash-down');
        void button.offsetWidth;
        button.classList.add(direction > 0 ? 'flash-up' : 'flash-down');
      }
    });
    (result.errors || []).forEach(error => {
      const index = markets.findIndex(market => market.symbol === error.symbol);
      if (index < 0) return;
      const button = document.querySelectorAll('#markets .market-select')[index];
      if (!liveQuotes.has(error.symbol)) button.querySelector('.market-quote-status').textContent = 'Quote unavailable';
    });
    applyQuoteSnapshots();updateLiveQuoteLabels();if(!document.hidden)draw();
  } catch {
    document.querySelectorAll('#markets .market-select').forEach(button => {
      button.classList.add('quote-stale');
      button.querySelector('.market-quote-status').textContent = 'Reconnecting quotes…';
    });
  } finally {
    quoteRequestRunning = false;
  }
}

let resizeDrawFrame=0;const resizeCharts=()=>{if(resizeDrawFrame)return;resizeDrawFrame=requestAnimationFrame(()=>{resizeDrawFrame=0;draw(false);});};const chartResizeObserver=new ResizeObserver(resizeCharts);chartResizeObserver.observe($('priceChart'));chartResizeObserver.observe($('rsiChart'));window.addEventListener('pageshow',resizeCharts);window.addEventListener('resize',resizeCharts);setInterval(()=>{if(apiKey)loadFeed();},15*60*1000);render();loadFeed();pollQuotes();setInterval(pollQuotes,5000);setInterval(updateLiveQuoteLabels,1000);setInterval(()=>{if(!document.hidden&&!apiKey){loadNativeMTF();if(!['1min','5min','15min','30min','1h','4h'].includes(frame)){const current=entry();if(!current||Date.now()-current.fetchedAt>(current.refreshAfter||1800)*1000)loadFeed();}}},60000);document.addEventListener('visibilitychange',()=>{if(!document.hidden){updateLiveQuoteLabels();draw();pollQuotes();}});

const aaSettingsButton=document.createElement('button');aaSettingsButton.type='button';aaSettingsButton.className='aa-settings';aaSettingsButton.textContent='⚙';aaSettingsButton.title='VWAP AA Inputs and Style';aaSettingsButton.setAttribute('aria-label','VWAP AA settings');aaSettingsButton.onclick=()=>VwapAA.open();const vwapToggle=$('vwapOn').closest('label'),vwapBox=document.createElement('div');vwapBox.className='indicator-box';vwapToggle.before(vwapBox);vwapBox.append(vwapToggle,aaSettingsButton);

const tramaGear=document.createElement('button');tramaGear.type='button';tramaGear.className='aa-settings';tramaGear.textContent='⚙';tramaGear.setAttribute('aria-label','TRAMA settings');tramaGear.title='TRAMA Inputs and Style';tramaGear.onclick=()=>TramaSettings.open();const tramaToggle=$('tramaOn').closest('label'),tramaBox=document.createElement('div');tramaBox.className='indicator-box';tramaToggle.before(tramaBox);tramaBox.append(tramaToggle,tramaGear);

const bbGear=document.createElement('button');bbGear.type='button';bbGear.className='aa-settings';bbGear.textContent='⚙';bbGear.setAttribute('aria-label','Bollinger Bands settings');bbGear.title='Bollinger Bands Inputs and Style';bbGear.onclick=()=>BBSettings.open();const bbToggle=$('bbOn').closest('label'),bbBox=document.createElement('div');bbBox.className='indicator-box';bbToggle.before(bbBox);bbBox.append(bbToggle,bbGear);
let bbHistoryLoading=false,bbHistoryRetryAt=0;
async function ensureBBHistory(){const tf=BBSettings.settings.timeframe,symbol=markets[selected].symbol;if(tf==='chart'||tf===frame||bbHistoryLoading||Date.now()<bbHistoryRetryAt)return;const existing=cache.get(symbol+'|'+tf);if(existing&&Date.now()-existing.fetchedAt<(existing.refreshAfter||60)*1000)return;bbHistoryLoading=true;try{const value=await fetchNativeHistory(symbol,tf);cache.set(symbol+'|'+tf,value);render();}catch(error){bbHistoryRetryAt=Date.now()+60000;showFeedNotice('Bollinger calculation timeframe: '+error.message);}finally{bbHistoryLoading=false;}}
setInterval(()=>{if(!document.hidden)ensureBBHistory();},60000);

function applyQuoteSnapshots(){
 for(const [symbol,quote] of liveQuotes){
  for(const [tf,duration] of Object.entries(Heisenberg.durations)){if(['2h','1week','1month'].includes(tf))continue;
   const history=cache.get(symbol+'|'+tf),last=history?.bars.at(-1);if(!last||quote.timestamp<last.time||quote.timestamp>=last.time+duration||quote.timestamp<=(last.quoteTime||0))continue;
   last.high=Math.max(last.high,quote.price);last.low=Math.min(last.low,quote.price);last.close=quote.price;last.quoteTime=quote.timestamp;
  }
 }
}

for(const [kind,id,name] of [['rsi','rsiOn','RSI'],['ma','maOn','Moving Average']]){const label=$(id).closest('label'),box=document.createElement('div'),gear=document.createElement('button');box.className='indicator-box';gear.type='button';gear.className='aa-settings';gear.textContent='⚙';gear.title=name+' Inputs and Style';gear.setAttribute('aria-label',name+' settings');gear.onclick=()=>OscSettings.open(kind);label.before(box);box.append(label,gear);}

const engineGear=document.createElement('button');engineGear.type='button';engineGear.className='aa-settings';engineGear.textContent='⚙';engineGear.setAttribute('aria-label','Heisenberg Confluence settings');engineGear.title='Heisenberg Confluence Inputs and Style';engineGear.onclick=()=>EngineSettings.open();const engineToggle=$('engineOn').closest('label'),engineBox=document.createElement('div');engineBox.className='indicator-box';engineToggle.before(engineBox);engineBox.append(engineToggle,engineGear);

// Collapse the whole oscillator pane while preserving a compact restore control.
const oscPaneToggle=document.createElement('button');oscPaneToggle.type='button';oscPaneToggle.id='oscPaneToggle';oscPaneToggle.setAttribute('aria-controls','rsiChart');document.querySelector('.rsi-header').prepend(oscPaneToggle);
// Mobile-only live oscillator caption; values come from the same series drawn below.
const mobileOscCaption=document.createElement('span');mobileOscCaption.id='cxMobileOscCaption';mobileOscCaption.className='cx-mobile-osc-caption';mobileOscCaption.setAttribute('aria-live','off');oscPaneToggle.after(mobileOscCaption);
// The divider is a separate touch target; do not alter feed initialization.
const mobileRsiDivider=document.createElement('div');mobileRsiDivider.id='cxMobileRsiDivider';mobileRsiDivider.setAttribute('role','separator');mobileRsiDivider.setAttribute('aria-orientation','horizontal');mobileRsiDivider.setAttribute('aria-label','Resize chart and RSI');mobileRsiDivider.tabIndex=0;document.querySelector('.rsi-header').before(mobileRsiDivider);mobileRsiDivider.append(mobileOscCaption);
const mobileRsiRestore=document.createElement('button');mobileRsiRestore.id='cxMobileRsiRestore';mobileRsiRestore.type='button';mobileRsiRestore.textContent='⌃';mobileRsiRestore.setAttribute('aria-label','Restore RSI panel');document.querySelector('.canvas-wrap').append(mobileRsiRestore);
let oscPaneCollapsed=false;try{oscPaneCollapsed=ChartStorage.getItem('market-osc-pane-collapsed')==='true';}catch{}
function sharedOscInstalled(){
 return !$('rsiOn').closest('.indicator-box').classList.contains('picker-removed');
}
function syncOscPane(){
 const installed=sharedOscInstalled(),shell=document.querySelector('.chart-shell');
 shell.classList.toggle('osc-pane-absent',!installed);
 shell.classList.toggle('osc-pane-collapsed',installed&&oscPaneCollapsed);
 oscPaneToggle.hidden=!installed;
 oscPaneToggle.textContent=oscPaneCollapsed?'▴':'▾';
 oscPaneToggle.title=oscPaneCollapsed?'Reopen indicator panel':'Collapse indicator panel';
 oscPaneToggle.setAttribute('aria-label',oscPaneToggle.title);
 oscPaneToggle.setAttribute('aria-expanded',String(installed&&!oscPaneCollapsed));
 mobileRsiRestore.hidden=true;mobileRsiDivider.hidden=!installed;
 $('rsiChart').setAttribute('aria-hidden',String(!installed||oscPaneCollapsed));
 requestAnimationFrame(draw);
}
oscPaneToggle.onclick=()=>{oscPaneCollapsed=!oscPaneCollapsed;hover=-1;crosshair=null;try{ChartStorage.setItem('market-osc-pane-collapsed',String(oscPaneCollapsed));}catch{}syncOscPane();};mobileRsiRestore.onclick=()=>{if(oscPaneCollapsed)oscPaneToggle.click();};syncOscPane();

// Mobile divider resizes both panes in-place, preserving previous height across collapse.
let mobileRsiHeight=130;
let lastExpandedRsiHeight=130;
const rsiShell=document.querySelector('.chart-shell');
const rsiCanvas=$('rsiChart');
const rsiHeader=document.querySelector('.rsi-header');
// The chart shell is a fixed-height flex column. Changing RSI's flex basis
// redistributes only the two plot panes; the shared time axis stays anchored.
function maxMobileRsiHeight(){
 const available=rsiShell.getBoundingClientRect().height;
 const header=rsiHeader.getBoundingClientRect().height||24;
 return Math.max(75,Math.min(available*.40,available-180-header));
}
function setMobileRsiHeight(value){
 const next=Math.max(0,Math.min(maxMobileRsiHeight(),value));
 // Close before the plot becomes too short to show a usable 0–100 scale.
 const collapse=next<18;
 if(!collapse){mobileRsiHeight=Math.max(75,next);lastExpandedRsiHeight=mobileRsiHeight;}
 else mobileRsiHeight=0;
 document.documentElement.style.setProperty('--cx-rsi-pane-height',mobileRsiHeight+'px');
 if(oscPaneCollapsed!==collapse){
  oscPaneCollapsed=collapse;
  try{ChartStorage.setItem('market-osc-pane-collapsed',String(collapse));}catch{}
  syncOscPane();
 }
 requestAnimationFrame(draw);
}
if(oscPaneCollapsed)mobileRsiHeight=0;
setMobileRsiHeight(mobileRsiHeight);
// Only the thin top divider handles resizing. Touches in the RSI canvas remain
// available for chart panning, crosshair and pinch; they never resize the pane.
let dividerDrag=null;
mobileRsiDivider.addEventListener('pointerdown',event=>{
 if(!document.documentElement.classList.contains('cx-mobile-chart')||event.button!==0)return;
 event.preventDefault();event.stopPropagation();
 dividerDrag={id:event.pointerId,y:event.clientY,height:mobileRsiHeight};
 mobileRsiDivider.setPointerCapture(event.pointerId);
});
mobileRsiDivider.addEventListener('pointermove',event=>{
 if(!dividerDrag||dividerDrag.id!==event.pointerId)return;
 event.preventDefault();event.stopPropagation();
 // Upward movement enlarges RSI; downward movement shrinks it. A closed pane
 // reopens from the same divider, with no extra restore/collapse button.
 setMobileRsiHeight(dividerDrag.height+dividerDrag.y-event.clientY);
});
for(const name of ['pointerup','pointercancel','lostpointercapture'])mobileRsiDivider.addEventListener(name,()=>{dividerDrag=null;});
mobileRsiDivider.addEventListener('keydown',event=>{
 if(event.key==='ArrowUp'||event.key==='ArrowDown'){
  event.preventDefault();
  setMobileRsiHeight((mobileRsiHeight||0)+(event.key==='ArrowUp'?(mobileRsiHeight?12:Math.max(85,lastExpandedRsiHeight)):-12));
 }
});
// Pinch is handled on the existing canvases. One-finger pan remains unchanged.
function enableMobilePinch(canvas){
 const pointers=new Map();let pinch=null;
 const isMobile=()=>document.documentElement.classList.contains('cx-mobile-chart');
 canvas.addEventListener('pointerdown',event=>{
  if(!isMobile()||event.pointerType!=='touch')return;
  pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(pointers.size===2){
   const [a,b]=[...pointers.values()],rect=canvas.getBoundingClientRect();
   pinch={distance:Math.max(8,Math.hypot(a.x-b.x,a.y-b.y)),count,offset,midX:(a.x+b.x)/2-rect.left,width:rect.width};
   dragging=null;hover=-1;crosshair=null;mobilePinchActive=true;
   // Keep pointer capture: releasing it emits lostpointercapture and prematurely ends the pinch.
   schedulePointerDraw();
  }
 },{passive:false});
 canvas.addEventListener('pointermove',event=>{
  if(!pointers.has(event.pointerId)||!isMobile())return;
  pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
  if(!pinch||pointers.size!==2)return;
  event.preventDefault();const [a,b]=[...pointers.values()];
  const distance=Math.max(8,Math.hypot(a.x-b.x,a.y-b.y));
  const ratio=distance/pinch.distance;const accelerated=Math.pow(ratio,1.45);
  const newCount=Math.max(18,Math.min(2000,pinch.count/accelerated));
  const midX=(a.x+b.x)/2-canvas.getBoundingClientRect().left;
  const fraction=Math.max(0,Math.min(1,(pinch.midX-15)/Math.max(1,pinch.width-79)));
  const currentFraction=Math.max(0,Math.min(1,(midX-15)/Math.max(1,canvas.clientWidth-79)));
  const anchor=bars().length-pinch.count-pinch.offset+pinch.count*fraction;
  count=newCount;offset=Math.max(-count+20,Math.min(Math.max(0,bars().length-20),bars().length+count*currentFraction-count-anchor));
  Object.assign(oscView,{count,offset});zoomPriceOverride=null;clearWheelFlower();schedulePointerDraw();
 },{passive:false});
 const release=event=>{pointers.delete(event.pointerId);if(pointers.size<2){pinch=null;mobilePinchActive=false;crosshair=null;schedulePointerDraw();}};
 canvas.addEventListener('pointerup',release);canvas.addEventListener('pointercancel',release);canvas.addEventListener('lostpointercapture',release);
}
enableMobilePinch($('priceChart'));enableMobilePinch($('rsiChart'));

// Compact chart navigation; preserve the market-card and MTF grid above.
const chartNavigation=document.createElement('div');chartNavigation.className='chart-navigation';
const chartTicker=document.createElement('strong');chartTicker.id='chartTicker';chartTicker.textContent=markets[selected].symbol;
const activeQuote=document.createElement('span');activeQuote.id='cxActiveQuote';activeQuote.append(document.createElement('strong'),document.createElement('small'));chartNavigation.append(chartTicker,activeQuote,document.querySelector('.timeframes'));
document.querySelector('.market-heading').prepend(chartNavigation);
const historyRanges=document.createElement('div');historyRanges.className='history-ranges';historyRanges.setAttribute('aria-label','Visible history range');
for(const range of ['1D','1W','1M','1Q','1Y','5Y','10Y','All']){const button=document.createElement('button');button.type='button';button.textContent=range==='All'?'All':range==='1M'?'MN1':range.replace(/^(\d+)([A-Z])$/, '$2$1');button.dataset.range=range;button.title='Show '+range+' of available history';button.onclick=()=>selectHistoryRange(range,button);historyRanges.append(button);}
chartNavigation.append(historyRanges);
async function selectHistoryRange(range,button){
 const wanted=range==='1D'?'5min':range==='1W'?'1h':range==='1M'?'4h':'1day';
 button.disabled=true;button.setAttribute('aria-busy','true');
 try{await selectFrame(wanted);if(frame!==wanted)return;
  const data=bars();if(!data.length)return;const last=data.at(-1).time,d=new Date(last);let since;
  if(range==='All')since=data[0].time;
  else if(range==='1D')since=last-86400000;
  else if(range==='1W')since=last-7*86400000;
  else{const months={'1M':1,'1Q':3,'1Y':12,'5Y':60,'10Y':120}[range];d.setUTCMonth(d.getUTCMonth()-months);since=d.getTime();}
  const first=data.findIndex(bar=>bar.time>=since),visible=data.length-Math.max(0,first);
  // Fit the requested history without fabricating unavailable candles.
  count=Math.max(20,Math.ceil(visible/0.95));offset=-Math.round(count*.05);Object.assign(oscView,{count,offset});verticalScales.price={factor:1,center:null};hover=-1;crosshair=null;draw();
  historyRanges.querySelectorAll('button').forEach(b=>b.classList.toggle('active',b===button));
  const tolerance=range==='1D'?3600000:range==='1W'?86400000:4*86400000;
  if(range!=='All'&&data[0].time>since+tolerance)showFeedNotice(range+' requested. Available feed history starts '+data[0].date.slice(0,10)+'. Showing available candles only.');
 }finally{button.disabled=false;button.removeAttribute('aria-busy');}
}

const chartLegend=document.querySelector('.legend');document.querySelector('.canvas-wrap').append(chartLegend);chartLegend.setAttribute('aria-label','Chart indicators');
const legendRows=document.createElement('div');legendRows.id='chartIndicatorList';legendRows.className='chart-indicator-list';
while(chartLegend.firstChild)legendRows.append(chartLegend.firstChild);
const legendToggle=document.createElement('button');legendToggle.type='button';legendToggle.id='chartLegendToggle';legendToggle.setAttribute('aria-controls',legendRows.id);
chartLegend.append(legendRows,legendToggle);
let legendCollapsed=false;try{legendCollapsed=ChartStorage.getItem('chart-indicator-list-collapsed')==='true';}catch{}
function syncChartLegend(){legendRows.hidden=legendCollapsed;legendRows.style.display=legendCollapsed?'none':'';legendToggle.textContent=legendCollapsed?'▾':'▴';legendToggle.title=legendCollapsed?'Show indicator controls':'Hide indicator controls';legendToggle.setAttribute('aria-label',legendToggle.title);legendToggle.setAttribute('aria-expanded',String(!legendCollapsed));}
legendToggle.onclick=()=>{legendCollapsed=!legendCollapsed;try{ChartStorage.setItem('chart-indicator-list-collapsed',String(legendCollapsed));}catch{}syncChartLegend();};syncChartLegend();


// Keep the existing MTF data and states; move only its presentation.
const mtfPanel=document.querySelector('.mtf-table');mtfPanel.classList.add('chart-mtf-panel');
document.querySelector('.canvas-wrap').append(mtfPanel);
const mtfGrid=mtfPanel.querySelector('table');mtfGrid.id='chartMTFGrid';
const mtfTableHead=mtfGrid.createTHead();mtfTableHead.hidden=true;
const mtfHeading=document.createElement('div');mtfHeading.className='chart-mtf-heading';
mtfHeading.append(mtfPanel.querySelector('.mtf-title'));mtfHeading.querySelector('.mtf-title').textContent='MTF';
const mtfToggle=document.createElement('button');mtfToggle.type='button';mtfToggle.id='chartMTFToggle';mtfToggle.setAttribute('aria-controls',mtfGrid.id);mtfHeading.append(mtfToggle);mtfPanel.prepend(mtfHeading);
let mtfCollapsed=false;try{mtfCollapsed=ChartStorage.getItem('chart-mtf-collapsed')==='true';}catch{}
function syncMTFPanel(){mtfGrid.hidden=mtfCollapsed;mtfToggle.textContent=mtfCollapsed?'▾':'▴';mtfToggle.setAttribute('aria-expanded',String(!mtfCollapsed));mtfToggle.title=mtfCollapsed?'Show Heisenberg timeframes':'Hide Heisenberg timeframes';mtfToggle.setAttribute('aria-label',mtfToggle.title);}
mtfToggle.onclick=()=>{mtfCollapsed=!mtfCollapsed;try{ChartStorage.setItem('chart-mtf-collapsed',String(mtfCollapsed));}catch{}syncMTFPanel();};syncMTFPanel();
const headerToggle=document.createElement('button');headerToggle.type='button';headerToggle.id='chartHeaderToggle';document.querySelector('article').append(headerToggle);document.querySelector('.toolbar').id='chartTopControls';document.querySelector('.market-heading').id='chartIndicatorControls';headerToggle.setAttribute('aria-controls','chartTopControls chartIndicatorControls');
let headerCollapsed=false;
// Account shell only: connect this menu to the CRM session and billing portal during integration.
const accountShell=document.createElement('div');accountShell.id='chartAccount';
const accountButton=document.createElement('button');accountButton.type='button';accountButton.id='chartAccountButton';accountButton.title='Account';accountButton.setAttribute('aria-label','Account');accountButton.setAttribute('aria-expanded','false');accountButton.setAttribute('aria-controls','chartAccountMenu');
accountButton.innerHTML='<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="10" cy="6.3" r="2.7"/><path d="M4.5 16c0-3.1 2.3-5 5.5-5s5.5 1.9 5.5 5"/></svg>';
const accountMenu=document.createElement('div');accountMenu.id='chartAccountMenu';accountMenu.hidden=true;accountMenu.setAttribute('aria-label','Account options');
const accountHeading=document.createElement('strong');accountHeading.textContent='Cortexa Charts';accountMenu.append(accountHeading);
accountShell.append(accountButton,accountMenu);document.querySelector('article').append(accountShell);
const accountDialog=document.createElement('dialog');accountDialog.id='chartAccountDialog';
const accountTitle=document.createElement('h2');accountTitle.id='chartAccountTitle';accountDialog.setAttribute('aria-labelledby',accountTitle.id);
const accountMessage=document.createElement('p');
const accountDismiss=document.createElement('button');accountDismiss.type='button';accountDismiss.textContent='Back to chart';accountDismiss.onclick=()=>accountDialog.close();accountDialog.append(accountTitle,accountMessage,accountDismiss);document.body.append(accountDialog);
function closeChartAccount(){accountMenu.hidden=true;accountButton.setAttribute('aria-expanded','false');}
function showAccountInfo(title,message){closeChartAccount();accountTitle.textContent=title;accountMessage.textContent=message;accountDialog.showModal();}
const menuItems=[
 ['Account','Profile and account settings will be available after this preview is connected to the Cortexa account service.'],
 ['Manage subscription','Plan, billing, renewal, and cancellation will be available after the Cortexa billing service is connected.'],
 ['Alerts','Price and indicator alerts are planned. Alert creation and notifications are not connected in this preview.'],
 ['Help','Choose a market card and timeframe to view its chart. Scroll over the chart to zoom; drag to move through history. Drag the right price scale to adjust vertical scale. Use the indicator controls and gears to customize your view. Market Watch changes instruments, Calendar shows economic events, and Reset view restores the default chart. Account and billing services are not connected in this preview.'],
 ['Sign in','This preview is not connected to Cortexa sign-in yet. Use the deployed Cortexa platform for your customer account.']
];
for(const [label,message] of menuItems){const button=document.createElement('button');button.type='button';button.textContent=label;button.onclick=()=>showAccountInfo(label,message);if(label==='Alerts'){const badge=document.createElement('span');badge.className='account-soon';badge.textContent='Planned';button.append(badge);}accountMenu.append(button);}
accountButton.onclick=()=>{const open=accountMenu.hidden;accountMenu.hidden=!open;accountButton.setAttribute('aria-expanded',String(open));};
document.addEventListener('pointerdown',event=>{if(!accountShell.contains(event.target))closeChartAccount();});
document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!accountMenu.hidden){closeChartAccount();accountButton.focus();}});
accountShell.addEventListener('focusout',event=>{if(!accountShell.contains(event.relatedTarget))closeChartAccount();});

function syncChartHeader(){closeChartAccount();document.querySelector('article').classList.toggle('chart-header-collapsed',headerCollapsed);headerToggle.textContent=headerCollapsed?'▾':'▴';headerToggle.title=headerCollapsed?'Show chart header':'Hide chart header';headerToggle.setAttribute('aria-label',headerToggle.title);headerToggle.setAttribute('aria-expanded',String(!headerCollapsed));requestAnimationFrame(draw);}
headerToggle.onclick=()=>{headerCollapsed=!headerCollapsed;try{ChartStorage.setItem('market-header-collapsed',String(headerCollapsed));}catch{}syncChartHeader();};syncChartHeader();

function onStreamReady(){streamHasConnected=true;nativeHistoryBlockedUntil=0;loadFeed();}
function replayRecentTick(symbol){const tick=streamLastTicks.get(symbol);if(tick)updateStreamCandles(symbol,tick);}
function updateStreamCandles(symbol,tick){
 const time=Date.parse(tick.timestamp),price=(Number(tick.bid)+Number(tick.ask))/2,tickId=tick.timestamp+'|'+tick.bid+'|'+tick.ask;
 for(const [tf,duration] of Object.entries(Heisenberg.durations)){if(['2h','1week','1month'].includes(tf))continue;
  const history=cache.get(symbol+'|'+tf);if(history?.derived)continue;if(!history||history.provider!=='biquote'||!history.bars.length)continue;
  const bucket=Math.floor(time/duration)*duration,last=history.bars.at(-1);if(bucket<last.time||time<(last.streamTime||0)||last.streamId===tickId)continue;
  if(bucket===last.time){last.high=Math.max(last.high,price);last.low=Math.min(last.low,price);last.close=price;if(time>history.fetchedAt&&Number.isFinite(last.volume))last.volume+=1;last.streamTime=time;last.streamId=tickId;}
  else{history.bars.push({date:new Date(bucket).toISOString(),time:bucket,open:price,high:price,low:price,close:price,volume:1,streamTime:time,streamId:tickId,partial:true});if(history.bars.length>2000)history.bars.shift();}
 }
}
function onMarketTick(tick){
 if(!window.ChartEmbed)window.ChartGridHost?.emitTick(tick);
 if(!tick)return;const market=markets.find(m=>m.symbol.replace('/','')===tick.symbol),bid=Number(tick.bid),ask=Number(tick.ask),time=Date.parse(tick.timestamp);if(!market||!(bid>0)||ask<bid||!Number.isFinite(time))return;
 const prior=streamLastTicks.get(market.symbol);if(prior&&(Date.parse(prior.timestamp)>time||(Date.parse(prior.timestamp)===time&&Number(prior.bid)===bid&&Number(prior.ask)===ask)))return;streamLastTicks.set(market.symbol,tick);
 const old=liveQuotes.get(market.symbol),price=(bid+ask)/2,direction=old?Math.sign(price-old.price):0;liveQuotes.set(market.symbol,{symbol:market.symbol,price,bid,ask,timestamp:time,receivedAt:Date.now(),direction:direction||old?.direction||0,dayDiffPercent:typeof tick.dayDiffPercent==='number'&&Number.isFinite(tick.dayDiffPercent)?tick.dayDiffPercent:null,source:'biquote · MT5 live midpoint stream'});updateStreamCandles(market.symbol,tick);
 const button=document.querySelectorAll('#markets .market-select')[markets.indexOf(market)];if(direction){button.classList.remove('flash-up','flash-down');void button.offsetWidth;button.classList.add(direction>0?'flash-up':'flash-down');}
 if(document.hidden){updateTabTitle();return;}
 if(!streamDrawPending){streamDrawPending=true;setTimeout(()=>{streamDrawPending=false;updateLiveQuoteLabels();if(!document.hidden)draw();},200);}
}

function dayChange(price,percent){if(!Number.isFinite(price)||price<=0||typeof percent!=='number'||!Number.isFinite(percent)||percent<=-100)return null;const openingPrice=price/(1+percent/100);return {amount:price-openingPrice,percent};}

window.CortexaDrawingPrice={fromY:(fraction,height)=>currentPriceBounds.center+currentPriceBounds.span/2-(fraction*height-15)/Math.max(1,height-15-priceBottomInset())*currentPriceBounds.span,toY:(value,height)=>(15+(currentPriceBounds.center+currentPriceBounds.span/2-value)/currentPriceBounds.span*(height-15-priceBottomInset()))/height,format:value=>format(value)};

;(()=>{
 function init(){
 const root=document.querySelector('#chartIndicatorControls');if(!root||root.dataset.toolbar43)return;
 const nav=root.querySelector('.chart-navigation'),actions=root.querySelector('.actions');if(!nav||!actions)return;root.dataset.toolbar43='true';root.dataset.toolbar44='true';root.dataset.toolbar45='true';
 function menu(group,title,cls){const d=document.createElement('details');d.className='cx43-menu '+cls;const s=document.createElement('summary');s.textContent=title;d.append(s);group.before(d);d.append(group);group.addEventListener('click',e=>{if(e.target.closest('button'))d.open=false;});return d;}
 const history=nav.querySelector('.history-ranges');if(history)menu(history,'History','cx43-history');
 const tf=nav.querySelector('.timeframes');const period=tf?menu(tf,'Period','cx43-period'):null;
 function setPeriodsCompact(compact){if(!period)return;if(compact){if(tf.parentNode!==period)period.append(tf);period.hidden=false;}else{if(tf.parentNode===period)period.before(tf);period.hidden=true;period.open=false;}}
 setPeriodsCompact(false);
 const more=document.createElement('details');more.className='cx43-menu cx43-more';more.innerHTML='<summary>More</summary><div class="cx43-panel"></div>';actions.append(more);const panel=more.lastElementChild;
 const slots=new Map();function track(){for(const el of [...actions.children])if(el!==more&&!slots.has(el)){const marker=document.createComment('toolbar slot');el.before(marker);slots.set(el,marker);}}
 function fit(){if(!root.clientWidth)return;track();for(const [el,marker] of slots)if(el.parentNode===panel)marker.after(el);more.hidden=true;root.classList.remove('cx43-compact');setPeriodsCompact(false);const fits=()=>nav.getBoundingClientRect().width+actions.getBoundingClientRect().width+12<=root.clientWidth;
 if(fits())return;more.hidden=false; if(fits()){more.hidden=true;return;}
 const priority=[...slots.keys()].filter(e=>!e.matches('#cortexaAI')).reverse();for(const el of priority){if(fits())break;if(el.getBoundingClientRect().width)panel.prepend(el);}
 if(!fits()){root.classList.add('cx43-compact');setPeriodsCompact(true);}
 if(!fits()){for(const el of [...actions.children])if(el!==more&&fits()===false&&el.getBoundingClientRect().width)panel.prepend(el);}if(!panel.children.length)more.hidden=true;
 }
 let pending=0;function schedule(){if(!pending)pending=requestAnimationFrame(()=>{pending=0;fit();});}new ResizeObserver(schedule).observe(root);new MutationObserver(records=>{if(records.some(r=>[...r.addedNodes].some(n=>n.nodeType===1&&n.parentNode===actions&&!slots.has(n)&&n!==more)))schedule();}).observe(actions,{childList:true});window.addEventListener('resize',schedule);document.fonts?.ready.then(schedule);document.addEventListener('pointerdown',e=>{for(const d of root.querySelectorAll('details[open]'))if(!d.contains(e.target))d.open=false;});document.addEventListener('keydown',e=>{if(e.key==='Escape')for(const d of root.querySelectorAll('details[open]'))d.open=false;});schedule();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();


// Mobile-only chrome; all actions delegate to the existing chart modules.
;(()=>{
 const mq=matchMedia('(max-width: 760px)');
 function initMobile(){
 const root=document.querySelector('#chartIndicatorControls'),article=document.querySelector('article'),shell=document.querySelector('.chart-shell');if(!root||!article||!shell)return;
 const el=(tag,cls)=>{const node=document.createElement(tag);node.className=cls;return node;};
 const chrome=el('div','cx-mobile-chrome'),tools=el('div','cx-mobile-tools'),quote=el('div','cx-mobile-quote'),bottom=el('nav','cx-mobile-bottom');bottom.setAttribute('aria-label','Mobile navigation');
 const glyph={menu:'M3 5h18M3 12h18M3 19h18',cross:'M12 2v5m0 10v5M2 12h5m10 0h5M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10',indicator:'M15 3c-5-4-6 5-6 9S7 23 3 20M5 10h10',swap:'M4 20l4.5-1 11-11a2.2 2.2 0 0 0-3.1-3.1l-11 11L4 20zM14.8 6.5l3 3',add:'M13 21H4V3h12v10m-9-6h6m-6 4h6m5 3v8m-4-4h8',ai:'M12 2q2 8 10 10-8 2-10 10-2-8-10-10 8-2 10-10',watch:'M8 5h13M8 12h13M8 19h13M3 5h1M3 12h1M3 19h1',charts:'M5 2v20M12 2v20M19 2v20M3 7h4v9H3zM10 10h4v8h-4zM17 4h4v10h-4z',account:'M3 6h18v15H3zM3 6l14-4v4m4 5h-7v5h7',history:'M12 2a10 10 0 1 0 0 20 10 10 0 1 0 0-20m0 4v6l4 3',news:'M3 3h18v18H3zM6 6h5v6H6zM14 7h4m-4 4h4M6 15h12m-12 3h12',calendar:'M3 5h18v16H3zM3 10h18M7 2v6m10-6v6',more:'M4 12h1m6 0h2m6 0h1'};
 function button(label,key,fn,withLabel=false){const b=el('button','cx-mobile-button');b.type='button';b.title=label;b.setAttribute('aria-label',label);b.innerHTML=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${glyph[key] || ''}"/></svg>`;if(withLabel){const s=el('span','');s.textContent=label;b.append(s);}b.onclick=fn;return b;}
 const click=id=>document.getElementById(id)?.click();const market=()=>[...root.querySelectorAll('.market-tool')].find(b=>b.textContent.includes('Market'))?.click();const indicators=()=>[...root.querySelectorAll('.market-tool')].find(b=>b.textContent.includes('Indicators'))?.click();
 const menu=el('details','cx-mobile-menu');menu.innerHTML='<summary aria-label="Chart menu">☰</summary>';const panel=el('div','cx-mobile-menu-panel');menu.append(panel);for(const [label,action] of [['Market Watch',market],['Indicators',indicators],['Reset view',()=>click('reset')],['Calendar',()=>click('calendarButton')],['Chart styles',()=>styleMenu.showModal()],['Account settings',()=>{const b=[...document.querySelectorAll('#chartAccountMenu button')].find(b=>b.textContent.trim()==='Account');b?.click();}],['Demo account',()=>window.CortexaPractice?.open()],['Account',()=>click('connectTradingAccount')]]){const b=el('button','');b.textContent=label;b.onclick=()=>{menu.open=false;action();};panel.append(b);}
 menu.querySelector('summary').addEventListener('click',e=>{if(window.CortexaPractice?.openMenu&&!menu.open){e.preventDefault();window.CortexaPractice.openMenu(()=>{menu.open=true;});}});
 const styleMenu=el('dialog','cx-mobile-style');for(const [label,id] of [['Candlesticks','candlesStyle'],['Line','lineStyle'],['OHLC Bars','ohlcStyle']]){const b=el('button','');b.textContent=label;b.onclick=()=>{click(id);styleMenu.close();};styleMenu.append(b);}const close=el('button','');close.textContent='Close';close.onclick=()=>styleMenu.close();styleMenu.append(close);document.body.append(styleMenu);
 const supportedFrames=[['1min','M1','Minutes'],['5min','M5','Minutes'],['15min','M15','Minutes'],['30min','M30','Minutes'],['1h','H1','Hours'],['2h','H2','Hours'],['4h','H4','Hours'],['1day','D1','Longer periods'],['1week','W1','Longer periods'],['1month','MN1','Longer periods']].filter(([value])=>['1day','1week','1month'].includes(value)||!!root.querySelector('[data-frame="'+value+'"]'));
 const tf=el('button','cx-mobile-frame');tf.type='button';tf.setAttribute('aria-label','Show quick timeframes');
 const quick=el('div','cx-mobile-quick-timeframes');quick.hidden=true;quick.setAttribute('aria-label','Quick timeframes');
 const picker=el('dialog','cx-mobile-timeframe-picker');picker.setAttribute('aria-label','Timeframes');
 const favoritesKey='cortexa-mobile-quick-frames-v1';let favorites;
 try{const stored=JSON.parse(ChartStorage.getItem(favoritesKey)||'null');favorites=Array.isArray(stored)?stored.filter(x=>supportedFrames.some(([v])=>v===x)):supportedFrames.map(([v])=>v);}catch{favorites=supportedFrames.map(([v])=>v);}
 let quickTimer=0;
 function closeQuick(){clearTimeout(quickTimer);quick.hidden=true;tools.classList.remove('cx-quick-open');}
 function resetQuickTimer(){clearTimeout(quickTimer);if(!quick.hidden)quickTimer=setTimeout(closeQuick,5000);}
 function chooseTimeframe(value){if(!supportedFrames.some(([v])=>v===value))return;closeQuick();if(picker.open)picker.close();selectFrame(value);tf.textContent=supportedFrames.find(([v])=>v===value)[1]+' ⌄';}
 function renderQuick(){quick.replaceChildren();for(const [value,label] of supportedFrames){if(!favorites.includes(value))continue;const b=el('button','');b.type='button';b.textContent=label;b.classList.toggle('active',frame===value);b.onclick=()=>chooseTimeframe(value);quick.append(b);}}
 tf.onclick=()=>{if(!quick.hidden){closeQuick();return;}renderQuick();quick.hidden=false;tools.classList.add('cx-quick-open');resetQuickTimer();};
 for(const type of ['pointerdown','pointermove','touchmove','scroll','wheel'])quick.addEventListener(type,resetQuickTimer,{passive:true});quick.addEventListener('focusin',resetQuickTimer);
 const gear=el('button','cx-mobile-timeframe-gear');gear.type='button';gear.textContent='⚙';gear.setAttribute('aria-label','Open full timeframe picker');gear.onclick=()=>{closeQuick();renderPicker();picker.showModal();};
 function renderPicker(){picker.replaceChildren();const head=el('div','cx-tf-heading');const title=el('strong','');title.textContent='Timeframes';const x=el('button','');x.type='button';x.textContent='×';x.setAttribute('aria-label','Close timeframe picker');x.onclick=()=>picker.close();head.append(title,x);picker.append(head);
 for(const group of ['Minutes','Hours','Longer periods']){const entries=supportedFrames.filter(([, ,g])=>g===group);if(!entries.length)continue;const h=el('h3','');h.textContent=group;const grid=el('div','cx-tf-grid');for(const [value,label] of entries){const b=el('button','');b.type='button';b.textContent=label;b.classList.toggle('active',frame===value);b.classList.toggle('favorite',favorites.includes(value));let hold=0,longPressed=false;const toggle=()=>{favorites=favorites.includes(value)?favorites.filter(v=>v!==value):[...favorites,value];try{ChartStorage.setItem(favoritesKey,JSON.stringify(favorites));}catch{}b.classList.toggle('favorite',favorites.includes(value));b.setAttribute('aria-pressed',String(favorites.includes(value)));};b.setAttribute('aria-pressed',String(favorites.includes(value)));b.title='Hold to pin or unpin quick access';b.onpointerdown=()=>{longPressed=false;hold=setTimeout(()=>{longPressed=true;toggle();},550);};for(const ev of ['pointerup','pointercancel','pointerleave'])b.addEventListener(ev,()=>clearTimeout(hold));b.onclick=()=>{if(!longPressed)chooseTimeframe(value);longPressed=false;};b.oncontextmenu=e=>{e.preventDefault();clearTimeout(hold);toggle();};grid.append(b);}picker.append(h,grid);}
 const note=el('p','cx-tf-note');note.textContent='Tap to select · Hold to pin/unpin quick access';picker.append(note);}
 picker.addEventListener('click',e=>{if(e.target===picker)picker.close();});document.body.append(picker);
 tools.append(quick);
 const mtfStrip=el('div','cx-mobile-mtf-strip');mtfStrip.id='cxMobileMTFStrip';mtfStrip.hidden=true;mtfStrip.setAttribute('aria-label','Multi-timeframe trends');for(const label of ['M1','M5','M15','M30','H1','H4']){const cell=el('span','cx-mobile-mtf-cell');cell.dataset.frame=label;mtfStrip.append(cell);}
 const mtfButton=el('button','cx-mobile-mtf-button');mtfButton.type='button';mtfButton.textContent='MTF';mtfButton.setAttribute('aria-label','Toggle multi-timeframe panel');mtfButton.setAttribute('aria-controls',mtfStrip.id);mtfButton.setAttribute('aria-pressed','false');mtfButton.setAttribute('aria-expanded','false');mtfButton.onclick=()=>{mtfStrip.hidden=!mtfStrip.hidden;mtfButton.setAttribute('aria-pressed',String(!mtfStrip.hidden));mtfButton.setAttribute('aria-expanded',String(!mtfStrip.hidden));syncMobileMTFStrip();requestAnimationFrame(draw);};const crosshairButton=button('Crosshair','cross',()=>{mobileCrosshairEnabled=!mobileCrosshairEnabled;crosshair=null;hover=-1;if(mobileCrosshairEnabled){const chart=$('priceChart');mobileCrosshairPosition={pane:'price',x:chart.width*.5,y:chart.height*.5};}else mobileCrosshairPosition=null;crosshairButton.setAttribute('aria-pressed',String(mobileCrosshairEnabled));crosshairButton.classList.toggle('cx-crosshair-active',mobileCrosshairEnabled);schedulePointerDraw();});crosshairButton.setAttribute('aria-pressed','false');tools.append(menu,crosshairButton,button('Indicators','indicator',indicators),tf,gear,mtfButton,button('Drawing tools','swap',()=>click('drawingToolsButton')),button('Cortexa AI','ai',()=>click('cortexaAI')),button('New Order','add',()=>window.CortexaNewOrder?.open()));const lightning=button('Toggle One Click Trading','lightning',()=>window.OneClickPanel?.toggle());lightning.classList.add('cx-mobile-lightning');lightning.innerHTML='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M13 2 5 13h7l-1 9 8-12h-7z"/></svg>';tools.append(lightning);
 const symbol=el('button','cx-mobile-symbol');
 // Slim switcher lists only markets already open in Watchlist. No prices or search.
 const tickerMenu=el('div','cx-mobile-ticker-switcher');tickerMenu.hidden=true;
 tickerMenu.setAttribute('role','menu');tickerMenu.setAttribute('aria-label','Switch open ticker');
 tickerMenu.id='cxMobileTickerSwitcher';symbol.setAttribute('aria-controls',tickerMenu.id);
 symbol.setAttribute('aria-haspopup','menu');symbol.setAttribute('aria-expanded','false');
 function closeTicker(){tickerMenu.hidden=true;symbol.setAttribute('aria-expanded','false');}
 function positionTicker(){const anchor=symbol.getBoundingClientRect();tickerMenu.style.top=Math.round(anchor.bottom+7)+'px';tickerMenu.style.left=Math.max(8,Math.min(Math.round(anchor.left),innerWidth-tickerMenu.offsetWidth-8))+'px';}
 function populateTicker(){tickerMenu.replaceChildren();markets.forEach((item,index)=>{const choice=el('button','cx-mobile-ticker-choice');choice.type='button';choice.setAttribute('role','menuitem');choice.textContent=item.name;choice.classList.toggle('is-current',index===selected);choice.onclick=()=>{choice.classList.add('is-pressed');selectMarket(index);closeTicker();};tickerMenu.append(choice);});}
 symbol.onclick=e=>{e.stopPropagation();if(!tickerMenu.hidden){closeTicker();return;}populateTicker();tickerMenu.hidden=false;symbol.setAttribute('aria-expanded','true');positionTicker();};
 document.body.append(tickerMenu);
 document.addEventListener('pointerdown',e=>{if(!tickerMenu.hidden&&!tickerMenu.contains(e.target)&&e.target!==symbol)closeTicker();});
 document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!tickerMenu.hidden){closeTicker();symbol.focus();}});
 window.addEventListener('resize',()=>{if(!tickerMenu.hidden)positionTicker();});
 window.addEventListener('scroll',()=>{if(!tickerMenu.hidden)positionTicker();},true);
 document.addEventListener('openmarketschange',()=>{if(!tickerMenu.hidden){populateTicker();positionTicker();}});
 const price=el('strong','cx-mobile-price'),change=el('span','cx-mobile-change'),quoteValues=el('div','cx-mobile-quote-values');quoteValues.append(price,change);quote.append(symbol,quoteValues);chrome.append(tools,mtfStrip,quote);root.after(chrome);syncMobileMTFStrip();const legendToggleHome=document.createComment('original active indicator toggle position');legendToggle.before(legendToggleHome);
 const quoteAnchor=document.createComment('desktop quote position');quote.before(quoteAnchor);const canvasWrap=shell.querySelector('.canvas-wrap');const tradingStrip=document.querySelector('article > .one-click-control-strip');const tradingAnchor=document.createComment('desktop trading strip');if(tradingStrip)tradingStrip.before(tradingAnchor);
 const news=el('dialog','cx-mobile-style');news.innerHTML='<h3>News</h3><p>Market news is not connected to the current chart feed.</p>';const nc=el('button','');nc.textContent='Close';nc.onclick=()=>news.close();news.append(nc);document.body.append(news);
 const terminalHistory=()=>{const t=document.getElementById('tradingTerminal');if(t?.hidden)click('terminalToggle');click('terminal-tab-history');};
 for(const [label,key,fn] of [['Watchlist','watch',market],['Charts','charts',()=>{const t=document.getElementById('tradingTerminal');if(t&&!t.hidden)click('terminalToggle');shell.scrollIntoView({block:'nearest'});}],['Account','account',()=>click('connectTradingAccount')],['History','history',terminalHistory],['Calendar','calendar',()=>click('calendarButton')]]){const b=button(label,key,fn,true);if(key==='charts')b.setAttribute('aria-current','page');bottom.append(b);}article.append(bottom);
 const bar=shell.querySelector('.charts-draw-bar');let openedByMobile=false;if(bar){const more=button('More drawing tools','more',()=>bar.classList.toggle('cx-mobile-expanded'));more.classList.add('cx-mobile-draw-more');bar.append(more);}
 function sync(){if(!mq.matches)return;notifyOneClickQuote();const m=markets[selected],q=liveQuotes.get(m.symbol),d=q&&dayChange(q.price,q.dayDiffPercent);symbol.textContent=m.symbol+' ▾';price.textContent=q?format(q.price,m.symbol):'—';change.textContent=d?(d.percent>=0?'+':'')+d.percent.toFixed(2)+'%':'—';quote.classList.toggle('negative',!!d&&d.percent<0);tf.textContent=(supportedFrames.find(([v])=>v===frame)?.[1]||'M1')+' ⌄';if(!quick.hidden)renderQuick();}
 let mobileVisualDefaultsApplied=false;
 function applyMobileVisualDefaults(active){
  if(!active)return;
  // Mobile reference uses a visible MTF strip, two oscillator traces and the study caption.
  // Only initialize the mobile defaults once; subsequent user toggles remain respected.
  if(!mobileVisualDefaultsApplied){
   for(const id of ['rsiOn','maOn']){const checkbox=document.getElementById(id);if(checkbox&&!checkbox.checked){checkbox.checked=true;checkbox.dispatchEvent(new Event('change',{bubbles:true}));}}
   mobileVisualDefaultsApplied=true;
  }
 }
 function layout(){const active=mq.matches&&!document.documentElement.classList.contains('chart-embedded');document.documentElement.classList.toggle('cx-mobile-chart',active);applyMobileVisualDefaults(active);if(tradingStrip){if(active)chrome.append(tradingStrip);else tradingAnchor.after(tradingStrip);}if(canvasWrap){if(active&&quote.parentNode!==canvasWrap)canvasWrap.prepend(quote);else if(!active&&quote.parentNode!==chrome)quoteAnchor.after(quote);}if(active){if(legendToggle.parentNode!==quote)quote.append(legendToggle);if(legendRows.parentNode!==quote)quote.append(legendRows);}else{if(legendRows.parentNode!==chartLegend)chartLegend.prepend(legendRows);if(legendToggle.parentNode!==chartLegend)legendToggleHome.after(legendToggle);}if(active&&window.OneClickPanel?.opened){window.OneClickPanel.reposition?.();}if(active){const rail=document.getElementById('markets');if(rail)rail.scrollLeft=0;}if(bar){if(active&&bar.hidden){/* Keep drawing tools closed on mobile until requested. */}else if(!active&&openedByMobile){if(!bar.hidden)click('drawingToolsButton');openedByMobile=false;bar.classList.remove('cx-mobile-expanded');}}sync();requestAnimationFrame(()=>{draw(false);requestAnimationFrame(()=>draw(false));});}
 const observer=new MutationObserver(sync);observer.observe(document.getElementById('cxActiveQuote'),{childList:true,subtree:true,characterData:true});observer.observe(document.getElementById('chartTicker'),{childList:true,subtree:true});document.addEventListener('click',()=>requestAnimationFrame(sync));mq.addEventListener('change',layout);layout();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initMobile,{once:true});else initMobile();
})();

;(()=>{let last=null,down=null;const pointers=new Set();const mobile=()=>document.documentElement.classList.contains('cx-mobile-chart');for(const canvas of [$('priceChart'),$('rsiChart')]){canvas.addEventListener('pointerdown',e=>{if(!mobile()||e.pointerType!=='touch')return;pointers.add(e.pointerId);if(pointers.size>1){down=null;last=null;return;}down={id:e.pointerId,x:e.clientX,y:e.clientY,t:performance.now()};});canvas.addEventListener('pointermove',e=>{if(down&&Math.hypot(e.clientX-down.x,e.clientY-down.y)>10){down=null;last=null;}});canvas.addEventListener('pointercancel',e=>{pointers.delete(e.pointerId);down=null;last=null;});canvas.addEventListener('pointerup',e=>{pointers.delete(e.pointerId);if(!down||down.id!==e.pointerId||pointers.size||performance.now()-down.t>250||mobileCrosshairEnabled){down=null;last=null;return;}const now=performance.now();if(last&&now-last.t<320&&Math.hypot(e.clientX-last.x,e.clientY-last.y)<25){last=null;verticalScales.rsi={factor:2,center:50};setMobileRsiHeight(130);$('reset').click();}else last={t:now,x:e.clientX,y:e.clientY};down=null;});}})();
