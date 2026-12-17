import React,{useEffect,useState} from "react";
import {useNavigate} from "../medicalRouter";
import {Flower2,Search,X} from "lucide-react";
import { aestheticClientsApi } from "../medicalApi";
import AestheticWorkspaceTabs from "./AestheticWorkspaceTabs";
import "./AestheticClients.css";
export default function AestheticConsultations(){
 const navigate=useNavigate(),base="/dashboard/aesthetic-wellness";
 const [search,setSearch]=useState(""),[page,setPage]=useState(1),[data,setData]=useState({items:[],pages:1}),[loading,setLoading]=useState(true),[error,setError]=useState("");
 useEffect(()=>{let live=true;setLoading(true);setError("");const timer=setTimeout(async()=>{try{const r=await aestheticClientsApi.list({search,page,limit:20});if(live)setData(r?.data??r??{items:[]});}catch(e){if(live){setData({items:[],pages:1});setError(e.message||"Unable to load clients");}}finally{if(live)setLoading(false);}},250);return()=>{live=false;clearTimeout(timer);};},[search,page]);
 return <div className="awc-page awc-consultations"><div className="awc-head"><h1><Flower2/> Aesthetic &amp; Wellness</h1><button className="awc-btn" onClick={()=>navigate(base)}><X/> Cancel</button></div><AestheticWorkspaceTabs active="Consultations"/><h2>Consultations</h2><p>Select a client to start.</p><label className="awc-search"><Search/><input value={search} onChange={e=>{setSearch(e.target.value);setPage(1);}} placeholder="Search clients by name, phone, or email..."/></label>{error&&<p role="alert">{error}</p>}<div className="awc-reference-table"><table><thead><tr><th>Client</th><th>Assigned Provider</th><th aria-label="Actions"/></tr></thead><tbody>{loading||!data.items?.length?<tr><td colSpan={3} className="awc-reference-empty">{loading?"Loading clients…":error?"Unable to load clients.":"No clients found."}</td></tr>:data.items.map(c=><tr key={c.id}><td>{c.name}</td><td>{c.providerName||"Unassigned"}</td><td><button className="awc-btn primary" onClick={()=>navigate("/dashboard/calendar", {state:{aestheticConsultation:{id:c.id,name:c.name,email:c.email}}})}>Select Client</button></td></tr>)}</tbody></table></div>{data.pages>1&&<div className="awc-pager"><button disabled={page<=1||loading} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page} of {data.pages}</span><button disabled={page>=data.pages||loading} onClick={()=>setPage(p=>p+1)}>Next</button></div>}</div>;
}
