import { useCallback, useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { Toasts } from "./components/Toasts";
import { api, SESSION_EXPIRED } from "./lib/api";
import { Administration } from "./screens/Administration";
import { Dashboard } from "./screens/Dashboard";
import { AuthCard, Login } from "./screens/Login";
import { NewConsultation } from "./screens/NewConsultation";
import { Results } from "./screens/Results";
import type { AuthUser, HealthResponse, ToastMessage, ViewName } from "./types";

export function App() {
  const [user, setUser] = useState<AuthUser | null | undefined>(undefined);
  const [sessionError, setSessionError] = useState("");
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    let active = true;
    api.authMe()
      .then(({ user }) => { if (active) setUser(user); })
      .catch((error: Error) => { if (active) setSessionError(error.message); });
    return () => { active = false; };
  }, [retryCount]);

  useEffect(() => {
    const expireSession = () => setUser(null);
    window.addEventListener(SESSION_EXPIRED, expireSession);
    return () => window.removeEventListener(SESSION_EXPIRED, expireSession);
  }, []);

  if (sessionError) {
    return (
      <AuthCard title="Não foi possível conectar" description={sessionError}>
        <button className="button secondary" onClick={() => {
          setSessionError("");
          setRetryCount((count) => count + 1);
        }}>Tentar novamente</button>
      </AuthCard>
    );
  }
  if (user === undefined) {
    return <AuthCard title="Conectando à plataforma" description="Verificando sua sessão…" />;
  }
  if (!user) return <Login onLogin={setUser} />;
  return <Workspace key={user.id} user={user} onLogout={() => setUser(null)} />;
}

function Workspace({ user, onLogout }: { user: AuthUser; onLogout: () => void }) {
  const [view, setView] = useState<ViewName>("new");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [loggingOut, setLoggingOut] = useState(false);

  const notify = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { ...toast, id }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 5000);
  }, []);
  const refreshData = useCallback(() => setRefreshKey((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    api.health()
      .then((status) => { if (active) setHealth(status); })
      .catch((error: Error) => {
        if (active) setHealth({ ok: false, integration: { available: false, detail: error.message } });
      });
    return () => { active = false; };
  }, [refreshKey]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await api.logout();
      onLogout();
    } catch (error) {
      setLoggingOut(false);
      notify({ type: "error", title: "Não foi possível sair", message: (error as Error).message });
    }
  }

  return (
    <>
      <AppShell
        view={view}
        onNavigate={setView}
        health={health}
        user={user}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
      >
        {view === "new" && (
          <NewConsultation health={health} notify={notify} onNavigate={setView} onDataChanged={refreshData} />
        )}
        {view === "results" && <Results refreshKey={refreshKey} notify={notify} />}
        {view === "dashboard" && <Dashboard refreshKey={refreshKey} notify={notify} />}
        {view === "admin" && user.role === "admin" && <Administration />}
      </AppShell>
      <Toasts items={toasts} onDismiss={(id) => setToasts((items) => items.filter((item) => item.id !== id))} />
    </>
  );
}
