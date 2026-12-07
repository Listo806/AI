import { createContext, useContext, useState, useEffect, useCallback, useRef } from "react";
import aiUnitsApi from "../api/aiUnitsApi";

// Single frontend source of truth for the AI Units balance. Mounted once at the
// dashboard shell so the sidebar meter and the global HUD share one value, and
// so any AI action can trigger a refresh via the `cortexa:ai-units-refresh`
// window event. Refreshes on focus and on a light interval for cross-device sync.
const AiUnitsContext = createContext(null);

const EMPTY = {
  balance: null,
  config: null,
  loading: true,
  refresh: () => {},
  showHud: false,
  unlimited: false,
};

export function AiUnitsProvider({ children }) {
  const [balance, setBalance] = useState(null);
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);
  const sequence = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++sequence.current;
    try {
      const b = await aiUnitsApi.getBalance();
      if (mounted.current && request === sequence.current) setBalance(b || null);
    } catch {
      if (mounted.current && request === sequence.current) setBalance(null);
    } finally {
      if (mounted.current && request === sequence.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    refresh();
    aiUnitsApi.getConfig().then(c => { if (mounted.current) setConfig(c); }).catch(() => {});
    const onFocus = () => refresh();
    const onRefresh = () => refresh();
    const onWorkspaceChange = () => { setBalance(null); setLoading(true); refresh(); };
    window.addEventListener("focus", onFocus);
    window.addEventListener("cortexa:ai-units-refresh", onRefresh);
    window.addEventListener("cortexa:workspace-ai-changed", onWorkspaceChange);
    const iv = setInterval(refresh, 45000);

    return () => {
      mounted.current = false;
      ++sequence.current;
      window.removeEventListener("cortexa:workspace-ai-changed", onWorkspaceChange);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("cortexa:ai-units-refresh", onRefresh);
      clearInterval(iv);
    };
  }, [refresh]);

  const value = {
    balance,
    config,
    loading,
    refresh,
    showHud: !!balance?.showHud,
    unlimited: !!balance?.unlimited,
  };

  return <AiUnitsContext.Provider value={value}>{children}</AiUnitsContext.Provider>;
}

export function useAiUnits() {
  return useContext(AiUnitsContext) || EMPTY;
}
