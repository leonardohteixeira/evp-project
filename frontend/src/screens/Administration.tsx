import { UserPlus } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import type { AuthUser } from "../types";

type Feedback = { message: string; type: "error" | "success" };

export function Administration() {
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [listStatus, setListStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [retryCount, setRetryCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [updatingUser, setUpdatingUser] = useState<number | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<Feedback | null>(null);
  const saving = submitting || updatingUser !== null;

  useEffect(() => {
    let active = true;
    api.listUsers()
      .then((accounts) => {
        if (!active) return;
        setUsers(accounts);
        setListStatus("ready");
      })
      .catch(() => { if (active) setListStatus("failed"); });
    return () => { active = false; };
  }, [retryCount]);

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const password = String(fields.get("password"));
    if (password !== fields.get("confirmation")) {
      setFeedback({ type: "error", message: "As senhas não coincidem." });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const account = await api.createUser(String(fields.get("username")), password);
      form.reset();
      setFeedback({ type: "success", message: `Conta de ${account.username} criada.` });
      setListStatus("loading");
      setRetryCount((count) => count + 1);
    } catch (error) {
      setFeedback({ type: "error", message: error instanceof Error ? error.message : "Não foi possível criar a conta." });
    } finally {
      setSubmitting(false);
    }
  }

  async function changeUserStatus(user: AuthUser) {
    if (saving) return;
    if (user.active && !window.confirm(`Inativar ${user.username}? As sessões abertas serão encerradas.`)) {
      return;
    }
    setUpdatingUser(user.id);
    setStatusFeedback(null);

    try {
      const updated = await api.setUserActive(user.id, !user.active);
      setUsers((accounts) => accounts.map((account) => account.id === updated.id ? updated : account));
      setStatusFeedback({
        type: "success",
        message: `Conta de ${updated.username} ${updated.active ? "ativada" : "inativada"}.`,
      });
    } catch (error) {
      setStatusFeedback({
        type: "error",
        message: error instanceof Error ? error.message : "Não foi possível alterar o status da conta.",
      });
    } finally {
      setUpdatingUser(null);
    }
  }

  return (
    <div className="admin-layout">
      <section className="surface-panel admin-panel" aria-labelledby="new-account-title">
        <div className="section-header"><div>
          <h2 id="new-account-title">Criar usuário</h2>
          <p>A nova conta poderá acessar as consultas da plataforma.</p>
        </div></div>
        <form className="access-form admin-form" onSubmit={createAccount}>
          <div className="form-field">
            <label htmlFor="new-username">Usuário</label>
            <input
              id="new-username"
              name="username"
              autoCapitalize="none"
              spellCheck={false}
              minLength={3}
              maxLength={64}
              aria-describedby="username-help"
              required
            />
            <small id="username-help">Use letras sem acentos, números, pontos, hifens ou sublinhados.</small>
          </div>
          <div className="form-field">
            <label htmlFor="new-password">Senha</label>
            <input
              id="new-password"
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              aria-describedby="password-help"
              required
            />
            <small id="password-help">Use pelo menos 12 caracteres.</small>
          </div>
          <label>Confirmar senha
            <input name="confirmation" type="password" autoComplete="new-password" minLength={12} maxLength={128} required />
          </label>
          {feedback && (
            <p className={`form-notice ${feedback.type}`} role={feedback.type === "error" ? "alert" : "status"}>
              {feedback.message}
            </p>
          )}
          <button type="submit" className="button primary" disabled={saving}>
            <UserPlus size={17} aria-hidden="true" /> {submitting ? "Criando…" : "Criar conta"}
          </button>
        </form>
      </section>

      <section className="surface-panel admin-panel" aria-labelledby="accounts-title">
        <div className="section-header"><div><h2 id="accounts-title">Usuários cadastrados</h2></div></div>
        {statusFeedback && (
          <p
            className={`form-notice admin-status-notice ${statusFeedback.type}`}
            role={statusFeedback.type === "error" ? "alert" : "status"}
          >
            {statusFeedback.message}
          </p>
        )}
        {listStatus === "loading" && <p className="admin-list-state" role="status">Carregando usuários…</p>}
        {listStatus === "failed" && <div className="admin-list-state">
          <p role="alert">Não foi possível carregar os usuários.</p>
          <button className="button secondary" onClick={() => {
            setListStatus("loading");
            setRetryCount((count) => count + 1);
          }}>Tentar novamente</button>
        </div>}
        {listStatus === "ready" && <div className="table-scroll">
          <table className="admin-users-table">
            <thead><tr>
              <th scope="col">Usuário</th>
              <th scope="col">Perfil</th>
              <th scope="col">Status</th>
              <th scope="col">Ação</th>
            </tr></thead>
            <tbody>{users.map((user) => (
              <tr key={user.id}>
                <td>{user.username}</td>
                <td>{user.role === "admin" ? "Administrador" : "Usuário"}</td>
                <td>
                  <span className={`status-badge ${user.active ? "status-account-active" : "status-account-inactive"}`}>
                    {user.active ? "Ativo" : "Inativo"}
                  </span>
                </td>
                <td>
                  {user.role === "admin" ? <span className="muted-cell">Protegido</span> : (
                    <button
                      type="button"
                      className={`button secondary admin-status-button${user.active ? " deactivate" : ""}`}
                      onClick={() => void changeUserStatus(user)}
                      disabled={saving}
                      aria-label={`${user.active ? "Inativar" : "Ativar"} ${user.username}`}
                      aria-busy={updatingUser === user.id}
                    >
                      {updatingUser === user.id ? "Salvando…" : user.active ? "Inativar" : "Ativar"}
                    </button>
                  )}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>}
      </section>
    </div>
  );
}
