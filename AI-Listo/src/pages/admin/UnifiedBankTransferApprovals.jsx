import React from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Landmark,Building2,ChartNoAxesCombined,PanelsTopLeft} from 'lucide-react';
import MarketplaceBankTransferApprovals from './MarketplaceBankTransferApprovals';
import ChartsBankTransferApprovals from './ChartsBankTransferApprovals';
import './unified-bank-transfers.css';
import './admin-reference.css';
import WorkspaceTransferApprovals from './WorkspaceTransferApprovals';

export default function UnifiedBankTransferApprovals(){
 const location=useLocation();
 const [workspace,setWorkspace]=React.useState(false);
 React.useEffect(()=>setWorkspace(false),[location.pathname]);
 const charts=location.pathname.includes('/charts/');
 return <div className="unified-transfers">
   <div className="unified-transfer-heading"><Landmark size={19}/><div><strong>Bank Transfer Management</strong></div></div>
   <div className="unified-transfer-tabs" role="navigation" aria-label="Bank transfer product">
    <Link to="/dashboard/admin/marketplace/bank-transfers" onClick={()=>setWorkspace(false)} className={!charts&&!workspace?'active':''}><Building2 size={17}/> Marketplace</Link>
    <Link to="/dashboard/admin/charts/payments" onClick={()=>setWorkspace(false)} className={charts&&!workspace?'active':''}><ChartNoAxesCombined size={17}/> Cortexa Charts</Link>
    <button type="button" onClick={()=>setWorkspace(true)} aria-pressed={workspace} className={workspace?'active':''}><PanelsTopLeft size={17}/> CRM Workspaces</button>
   </div>
   {workspace?<WorkspaceTransferApprovals/>:charts?<ChartsBankTransferApprovals/>:<MarketplaceBankTransferApprovals/>}
 </div>;
}
