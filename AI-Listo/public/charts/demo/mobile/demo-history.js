'use strict';
(function(root){
 const n=v=>v==null||v===''?null:Number.isFinite(Number(v))?Number(v):null;
 const title=s=>s? s[0].toUpperCase()+s.slice(1):'';
 function normalize(raw){
  const a=raw.account, byPosition=new Map(), byOrder=new Map();
  const deals=raw.deals.map(d=>({id:d.id,orderId:d.order_id,positionId:d.position_id,symbol:d.symbol,side:title(d.direction==='out'?(d.side==='buy'?'sell':'buy'):d.side),direction:d.direction,time:d.executed_at,lots:n(d.volume),price:n(d.price),gross:n(d.realized),commission:-n(d.commission),swap:n(d.swap)}));
  for(const d of deals){if(!byPosition.has(d.positionId))byPosition.set(d.positionId,[]);byPosition.get(d.positionId).push(d);if(d.direction==='in')byOrder.set(d.orderId,d);}
  const sum=(rows,k)=>rows.every(r=>r[k]!=null)?rows.reduce((s,r)=>s+r[k],0):null;
  const positions=raw.positions.map(p=>{const ds=byPosition.get(p.id)||[],out=ds.filter(d=>d.direction==='out'),ins=ds.filter(d=>d.direction==='in'),lots=sum(out,'lots');return {id:p.id,symbol:p.symbol,side:title(p.side),openedAt:p.opened_at,closedAt:p.closed_at,entry:n(p.entry_price),exit:lots>0?out.reduce((s,d)=>s+d.price*d.lots,0)/lots:null,lots:out.length?lots:null,gross:out.length?sum(out,'gross'):null,commission:ins.length&&out.length?sum(ds,'commission'):null,swap:out.length?sum(ds,'swap'):null,sl:n(p.sl),tp:n(p.tp)};});
  const orders=raw.orders.map(o=>({id:o.id,positionId:byOrder.get(o.id)?.positionId,symbol:o.symbol,side:title(o.side),type:title(o.kind),status:title(o.status),requested:n(o.volume),filled:byOrder.get(o.id)?.lots??(o.status==='filled'?null:0),price:n(o.requested_price),time:o.created_at}));
  const cash=raw.ledger.filter(l=>['deposit','withdrawal','reset'].includes(l.kind)).map(l=>({id:l.id,type:title(l.kind),amount:n(l.amount),time:l.occurred_at}));
  let balance=0;const realizedBalance=raw.ledger.map(l=>{balance=l.kind==='reset'?Number(l.amount):balance+Number(l.amount);return {date:l.occurred_at,balance};});
  return {account:a.account_type+' · '+a.id.slice(0,8),accountId:a.id,currency:a.currency,timezone:a.timezone,balance:n(a.balance),positions,orders,deals,cash,realizedBalance};
 }
 if(typeof module!=='undefined')module.exports={normalize};else root.CortexaDemoHistory={normalize};
})(typeof window==='undefined'?null:window);
