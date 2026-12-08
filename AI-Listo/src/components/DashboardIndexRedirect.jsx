import { Navigate } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import { isInternalAccount } from "../utils/internalAccess";
import { selectedWorkspaceRoute } from "../utils/selectedWorkspace";

/**
 * Redirects /dashboard to the default page based on user role.
 * Super Admin and Admin -> /dashboard/admin/customers
 */
export default function DashboardIndexRedirect() {
  const { user } = useAuth();
  const role = user?.role?.toLowerCase?.() || user?.role;

  if (isInternalAccount(user) || role === "super_admin" || role === "admin") {
    return <Navigate to="/dashboard/admin/customers" replace />;
  }

  return <Navigate to={selectedWorkspaceRoute(user) || "/dashboard/whatsapp"} replace />;
}
