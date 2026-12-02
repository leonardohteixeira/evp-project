import { useCallback, useEffect, useState } from "react";
import { AppShell } from "./components/AppShell";
import { GoogleSignIn } from "./components/GoogleSignIn";
import { Toasts } from "./components/Toasts";
import { api } from "./lib/api";
import { Dashboard } from "./screens/Dashboard";
import { NewConsultation } from "./screens/NewConsultation";
import { Results } from "./screens/Results";
import type { AuthConfig, AuthUser, HealthResponse, ToastMessage, ViewName } from "./types";

export function App() {
  const [view, setView] = useState<ViewName>("new");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [authConfig, setAuthConfig] = useState<AuthConfig | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState("");

  useEffect(() => {
    api.authConfig()
      .then(async (config) => {
        setAuthConfig(config);
        if (!config.required) return;
        if (!config.configured) {
          setAuthError("Configure GOOGLE_CLIENT_ID e JURIS_SC_SESSION_SECRET no servidor.");
          return;
        }
        const session = await api.authMe();
        setUser(session.user);
      })
      .catch((error: unknown) => {
        setAuthError(error instanceof Error ? error.message : "Não foi possível verificar o login.");
      });
  }, []);

  const notify = useCallback((toast: Omit<ToastMessage, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((items) => [...items, { ...toast, id }]);
    window.setTimeout(() => setToasts((items) => items.filter((item) => item.id !== id)), 5000);
  }, []);

  const refreshData = useCallback(() => setRefreshKey((value) => value + 1), []);

  const handleGoogleCredential = useCallback(async (credential: string) => {
    const session = await api.googleLogin(credential);
    setUser(session.user);
  }, []);

  const handleLogout = useCallback(async () => {
    await api.logout();
    setUser(null);
  }, []);

  useEffect(() => {
    api.health()
      .then(setHealth)
      .catch((error) => {
        setHealth({ ok: false, integration: { available: false, detail: error.message } });
      });
  }, [refreshKey]);

  if (!authConfig) {
    return <AuthMessage title="Conectando à plataforma" message={authError || "Verificando a configuração de acesso…"} />;
  }
  if (authConfig.required && !authConfig.configured) {
    return <AuthMessage title="Login não configurado" message={authError} />;
  }
  if (authConfig.required && !user) {
    return (
      <div className="auth-page">
        <section className="auth-card">
          <div className="auth-mark"><span>J</span></div>
          <p className="auth-eyebrow">Juris SC</p>
          <h1>Acesse sua plataforma</h1>
          <p className="auth-copy">Entre com uma conta Google terminada em <strong>@gmail.com</strong>.</p>
          <GoogleSignIn clientId={authConfig.clientId} onCredential={handleGoogleCredential} />
          {authError && <p className="auth-error" role="alert">{authError}</p>}
          <small>Somente endereços @gmail.com verificados são aceitos.</small>
        </section>
      </div>
    );
  }

  return (
    <>
      <AppShell view={view} onNavigate={setView} health={health} user={user} onLogout={handleLogout}>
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

function AuthMessage({ title, message }: { title: string; message: string }) {
  return (
    <div className="auth-page">
      <section className="auth-card">
        <div className="auth-mark"><span>J</span></div>
        <p className="auth-eyebrow">Juris SC</p>
        <h1>{title}</h1>
        <p className="auth-copy">{message}</p>
      </section>
    </div>
  );
}
