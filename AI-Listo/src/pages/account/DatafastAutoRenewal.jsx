import {useEffect,useState,useRef} from 'react';
import apiClient from '../../api/apiClient';
export default function DatafastAutoRenewal({teamId}) {
 const [data,setData]=useState(null),[consent,setConsent]=useState(false),[error,setError]=useState(''),[busy,setBusy]=useState(false); const lock=useRef(false);
 const path=`/datafast/recurring/${encodeURIComponent(teamId)}`;
 useEffect(()=>{let live=true;if(teamId)apiClient.request(path).then(r=>{if(live)setData(r)}).catch(()=>{});return()=>{live=false}},[teamId,path]);
 const q=data?.quote;if(!q)return null;
 async function change(enabled){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await apiClient.request(path,{method:'POST',body:JSON.stringify({enabled,version:'v1',orderId:q.order_id,methodId:q.method_id,amountCents:Number(q.amount_cents),billingPeriod:q.billing_period})});setData(await apiClient.request(path));setConsent(false)}catch{setError('Unable to confirm change. Refresh before retrying.')}finally{lock.current=false;setBusy(false)}}
 return <section style={{padding:16,border:'1px solid #ddd',borderRadius:8,marginTop:12}}><h3>Automatic renewal</h3><p>{q.enabled?'Enabled':'Disabled'} · USD {(Number(q.amount_cents)/100).toFixed(2)} / {q.billing_period}</p><p>Next billing: {new Date(q.current_period_end).toLocaleDateString()}</p>{q.enabled?<button type="button" disabled={busy} onClick={()=>change(false)}>Disable automatic renewal</button>:data.available?<><label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/> I authorize recurring charges of the displayed amount using my saved payment method until I disable renewal.</label><button type="button" disabled={!consent||busy} onClick={()=>change(true)}>Enable automatic renewal</button></>:<p>Automatic renewal is not available yet.</p>}{error&&<p role="alert">{error}</p>}</section>
}
