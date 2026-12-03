import type {
  ConsultationItem,
  ConsultationRun,
  DashboardData,
  HealthResponse,
  AuthUser,
} from "../types";

export const SESSION_EXPIRED = "juris-sc:session-expired";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      credentials: "same-origin",
      headers: {
        "Content-Type": "application/json",
        ...init?.headers,
      },
    });
  } catch {
    throw new Error("Não foi possível conectar à API local. Verifique se o backend está em execução.");
  }
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 401 && path !== "/api/auth/login") {
      window.dispatchEvent(new Event(SESSION_EXPIRED));
    }
    throw new Error(payload.error || "A operação não pôde ser concluída.");
  }
  return payload as T;
}

export const api = {
  authMe: () => request<{ user: AuthUser | null }>("/api/auth/me"),
  login: (username: string, password: string) =>
    request<{ user: AuthUser }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () =>
    request<{ user: null }>("/api/auth/logout", {
      method: "POST",
      body: "{}",
    }),
  listUsers: () => request<AuthUser[]>("/api/admin/users"),
  createUser: (username: string, password: string) =>
    request<AuthUser>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  setUserActive: (userId: number, active: boolean) =>
    request<AuthUser>(`/api/admin/users/${userId}/status`, {
      method: "POST",
      body: JSON.stringify({ active }),
    }),
  health: () => request<HealthResponse>("/api/integration"),
  dashboard: () => request<DashboardData>("/api/dashboard"),
  listRuns: () => request<ConsultationRun[]>("/api/runs"),
  listResults: () => request<ConsultationItem[]>("/api/results"),
  getRun: (id: string) => request<ConsultationRun>(`/api/runs/${id}`),
  createRun: (
    fileName: string,
    processes: Array<{ row_number: number; process_number: string }>,
  ) =>
    request<ConsultationRun>("/api/runs", {
      method: "POST",
      body: JSON.stringify({ file_name: fileName, processes }),
    }),
  startRun: (id: string) =>
    request<ConsultationRun>(`/api/runs/${id}/start`, {
      method: "POST",
      body: "{}",
    }),
};

