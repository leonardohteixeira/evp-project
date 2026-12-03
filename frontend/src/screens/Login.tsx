import { Scale } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import type { AuthUser } from "../types";

export function AuthCard({ title, description, children }: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <main className="auth-page">
      <section className="auth-card" aria-labelledby="auth-title">
        <div className="auth-mark" aria-hidden="true"><Scale size={25} strokeWidth={1.8} /></div>
        <p className="auth-eyebrow">Juris SC</p>
        <h1 id="auth-title">{title}</h1>
        <p className="auth-copy">{description}</p>
        {children}
      </section>
    </main>
  );
}

export function Login({ onLogin }: { onLogin: (user: AuthUser) => void }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const fields = new FormData(event.currentTarget);
    setSubmitting(true);
    setError("");
    try {
      const { user } = await api.login(String(fields.get("username")), String(fields.get("password")));
      onLogin(user);
    } catch (error) {
      setError(error instanceof Error ? error.message : "Não foi possível entrar.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthCard title="Acesse sua plataforma" description="Entre com a conta criada pelo administrador.">
      <form className="access-form" onSubmit={submit}>
        <label>Usuário
          <input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={64} required />
        </label>
        <label>Senha
          <input name="password" type="password" autoComplete="current-password" maxLength={128} required />
        </label>
        {error && <p className="form-notice error" role="alert">{error}</p>}
        <button type="submit" className="button primary" disabled={submitting}>
          {submitting ? "Entrando…" : "Entrar"}
        </button>
      </form>
    </AuthCard>
  );
}
