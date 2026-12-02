import {
  BarChart3,
  ChevronLeft,
  CircleHelp,
  FileSearch,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  SearchCheck,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AuthUser, HealthResponse, ViewName } from "../types";

interface AppShellProps {
  children: ReactNode;
  view: ViewName;
  onNavigate: (view: ViewName) => void;
  health: HealthResponse | null;
  user: AuthUser | null;
  onLogout: () => void;
}

const pages: Record<ViewName, { title: string; subtitle: string }> = {
  new: {
    title: "Nova consulta",
    subtitle: "Importe sua planilha e acompanhe cada processo com clareza.",
  },
  results: {
    title: "Resultados",
    subtitle: "Encontre consultas anteriores e examine cada retorno do script.",
  },
  dashboard: {
    title: "Dashboard",
    subtitle: "Uma visão objetiva do histórico armazenado neste computador.",
  },
};

const navigation: Array<{ id: ViewName; label: string; icon: typeof FileSearch }> = [
  { id: "new", label: "Nova consulta", icon: FileSearch },
  { id: "results", label: "Resultados", icon: SearchCheck },
  { id: "dashboard", label: "Dashboard", icon: BarChart3 },
];

export function AppShell({ children, view, onNavigate, health, user, onLogout }: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const page = pages[view];

  const navigate = (next: ViewName) => {
    onNavigate(next);
    setMobileOpen(false);
  };

  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      {mobileOpen && (
        <button
          className="sidebar-backdrop"
          aria-label="Fechar menu"
          onClick={() => setMobileOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}>
        <div className="brand-row">
          <div className="brand-mark" aria-hidden="true">
            <Scale size={22} strokeWidth={1.8} />
          </div>
          <span className="brand-name">Juris SC</span>
          <button
            className="icon-button sidebar-toggle desktop-only"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expandir menu" : "Recolher menu"}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
          </button>
          <button
            className="icon-button sidebar-toggle mobile-only"
            onClick={() => setMobileOpen(false)}
            aria-label="Fechar menu"
          >
            <X size={20} />
          </button>
        </div>

        <nav className="sidebar-nav" aria-label="Navegação principal">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${view === item.id ? "active" : ""}`}
                onClick={() => navigate(item.id)}
                aria-current={view === item.id ? "page" : undefined}
                title={collapsed ? item.label : undefined}
              >
                <Icon size={20} strokeWidth={1.8} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="integration-state">
          <span
            className={`integration-dot ${health?.integration.available ? "online" : "offline"}`}
          />
          <div>
            <strong>{health?.integration.available ? "Script conectado" : "Script pendente"}</strong>
            <small>{health?.integration.available ? "Pronto para consultar" : "Configure no backend"}</small>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <button
            className="icon-button menu-button"
            onClick={() => setMobileOpen(true)}
            aria-label="Abrir menu"
          >
            <Menu size={22} />
          </button>
          <div className="page-heading">
            <h1>{page.title}</h1>
            <p>{page.subtitle}</p>
          </div>
          <div className="topbar-actions">
            <a
              className="icon-button"
              href="https://www.cnj.jus.br/programas-e-acoes/numeracao-unica/"
              target="_blank"
              rel="noreferrer"
              aria-label="Ajuda sobre numeração CNJ"
              title="Ajuda sobre numeração CNJ"
            >
              <CircleHelp size={21} />
            </a>
            <div className="topbar-separator" />
            {user ? (
              <button className="account-button" onClick={onLogout} title={`Sair de ${user.email}`}>
                <span className="local-avatar">{user.email[0]?.toUpperCase() ?? "G"}</span>
                <span className="account-email">{user.email}</span>
                <span className="account-logout">Sair</span>
              </button>
            ) : <div className="local-avatar" title="Ambiente local">L</div>}
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}

