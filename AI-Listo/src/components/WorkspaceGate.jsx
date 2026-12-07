import { useEffect, useState } from "react";
import workspaceApi from "../api/workspaceApi";
import WorkspaceSkeleton from "./WorkspaceSkeleton";
import WorkspaceBankQuote from "./WorkspaceBankQuote";
import { useAuth } from "../context/AuthContext";
export default function WorkspaceGate({ workspaceId, children }) {
  const { user } = useAuth();
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let alive = true;
    setState({});
    workspaceApi.getAccess().then(result => {
      if (!alive) return;
      const ws = result?.workspaces?.find(w => w.id === workspaceId);
      setState({ workspaceId, userId: user?.id, ws, error: !ws });
    }).catch(() => { if (alive) setState({ workspaceId, userId: user?.id, error: true }); });
    return () => { alive = false; };
  }, [workspaceId, user?.id, retry]);
  if (state.workspaceId !== workspaceId || state.userId !== user?.id) return <WorkspaceSkeleton />;
  if (state.error) return <section role="alert"><p>Unable to verify workspace access.</p><button onClick={() => setRetry(n => n + 1)}>Retry</button></section>;
  if (state.ws?.accessible === true) return children;
  return <section style={{ maxWidth: 520, margin: "48px auto", padding: 24 }}>
    <h2>{state.ws?.name} is a paid workspace</h2>
    <WorkspaceBankQuote key={workspaceId} workspaceId={workspaceId} />
  </section>;
}
