import React from 'react';
import {Link,useLocation} from 'react-router-dom';
import {Landmark,Building2,ChartNoAxesCombined,PanelsTopLeft} from 'lucide-react';
import MarketplaceBankTransferApprovals from './MarketplaceBankTransferApprovals';
import ChartsBankTransferApprovals from './ChartsBankTransferApprovals';
import './unified-bank-transfers.css';
import './admin-reference.css';
import './admin-header-update.css';
import WorkspaceTransferApprovals from './WorkspaceTransferApprovals';

export default function UnifiedBankTransferApprovals(){
 const location=useLocation();
 const [workspace,setWorkspace]=React.useState(false);
 React.useEffect(()=>setWorkspace(false),[location.pathname]);
 const charts=location.pathname.includes('/charts/');
 const tabs = <div className="unified-transfer-tabs" role="navigation" aria-label="Bank transfer product">
    <Link to="/dashboard/admin/marketplace/bank-transfers" onClick={()=>setWorkspace(false)} className={!charts&&!workspace?'active':''}><Building2 size={17}/> Marketplace</Link>
    <Link to="/dashboard/admin/charts/payments" onClick={()=>setWorkspace(false)} className={charts&&!workspace?'active':''}><ChartNoAxesCombined size={17}/> Cortexa Charts</Link>
    <button type="button" onClick={()=>setWorkspace(true)} aria-pressed={workspace} className={workspace?'active':''}><PanelsTopLeft size={17}/> CRM Workspaces</button>
   </div>;
 const renderHeader = actions => <><div className="unified-transfer-heading"><Landmark size={19}/><h1>Bank Transfer Management</h1><div className="unified-transfer-actions">{actions}</div></div>{tabs}</>;
 return <div className="unified-transfers">
   {workspace?<WorkspaceTransferApprovals renderHeader={renderHeader}/>:charts?<ChartsBankTransferApprovals renderHeader={renderHeader}/>:<MarketplaceBankTransferApprovals renderHeader={renderHeader}/>}
 </div>;
}
