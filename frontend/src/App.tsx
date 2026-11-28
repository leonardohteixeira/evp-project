import { useCallback, useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { Toasts } from "./components/Toasts";
import { api } from "./lib/api";
import { Dashboard } from "./screens/Dashboard";
import { NewConsultation } from "./screens/NewConsultation";
import { Results } from "./screens/Results";
import type { HealthResponse, ToastMessage, ViewName } from "./types";

export function App() {
  const [view, setView] = useState<ViewName>("new");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);

  const notify = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { ...toast, id }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 5000);
  }, []);

  const refreshData = useCallback(() => setRefreshKey((value) => value + 1), []);

  useEffect(() => {
    api.health()
      .then(setHealth)
      .catch((error) => {
        setHealth({ ok: false, integration: { available: false, detail: error.message } });
      });
  }, [refreshKey]);

  return (
    <>
      <AppShell view={view} onNavigate={setView} health={health}>
        {view === "new" && (
          <NewConsultation
            health={health}
            notify={notify}
            onNavigate={setView}
            onDataChanged={refreshData}
          />
        )}
        {view === "results" && <Results refreshKey={refreshKey} notify={notify} />}
        {view === "dashboard" && <Dashboard refreshKey={refreshKey} notify={notify} />}
      </AppShell>
      <Toasts
        items={toasts}
        onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))}
      />
    </>
  );
}
