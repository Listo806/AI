import React from "react";
import {useNavigate} from "react-router-dom";
import {Home,UsersRound,ClipboardList,CalendarDays} from "lucide-react";
import "./aestheticWellnessWorkspace.css";
export default function AestheticWorkspaceTabs({active}) {
 const navigate=useNavigate(); const base="/dashboard/aesthetic-wellness";
 return <nav className="awr-tabs awr-subpage-tabs" aria-label="Aesthetic workspace">{[[Home,"Overview",base],[UsersRound,"Clients",base+"/clients"],[ClipboardList,"Consultations",base+"/consultations"],[CalendarDays,"Calendar","/dashboard/calendar?workspace_id=aesthetic-wellness"]].map(([Icon,label,url])=><button type="button" key={label} className={active===label?"active":""} aria-current={active===label?"page":undefined} onClick={()=>navigate(url)}><Icon/>{label}</button>)}</nav>;
}
