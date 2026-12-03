import {
  BarChart3,
  CircleHelp,
  FileSearch,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  SearchCheck,
  UsersRound,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { AuthUser, HealthResponse, ViewName } from "../types";

interface AppShellProps {
  children: ReactNode;
  view: ViewName;
  onNavigate: (view: ViewName) => void;
  health: HealthResponse | null;
  user: AuthUser;
  onLogout: () => void;
  loggingOut: boolean;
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
  admin: {
    title: "Administração",
    subtitle: "Crie contas e confira quem tem acesso à plataforma.",
  },
};

const navigation: Array<{ id: ViewName; label: string; icon: typeof FileSearch }> = [
  { id: "new", label: "Nova consulta", icon: FileSearch },
  { id: "results", label: "Resultados", icon: SearchCheck },
  { id: "dashboard", label: "Dashboard", icon: BarChart3 },
  { id: "admin", label: "Administração", icon: UsersRound },
];

export function AppShell({ children, view, onNavigate, health, user, onLogout, loggingOut }: AppShellProps) {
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
          {navigation.filter((item) => item.id !== "admin" || user.role === "admin").map((item) => {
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
            <button className="account-button" onClick={onLogout} disabled={loggingOut} aria-label="Sair da plataforma">
              <span className="local-avatar" aria-hidden="true">{user.username[0].toUpperCase()}</span>
              <span className="account-name" title={user.username}>{user.username}</span>
              <span className="account-logout">{loggingOut ? "Saindo…" : "Sair"}</span>
            </button>
          </div>
        </header>
        <main className="main-content">{children}</main>
      </div>
    </div>
  );
}

