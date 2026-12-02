import type {
  ConsultationItem,
  ConsultationRun,
  DashboardData,
  HealthResponse,
  AuthConfig,
  AuthUser,
} from "../types";

const API_ROOT = import.meta.env.VITE_API_URL ?? "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      ...init,
      credentials: "include",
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
    throw new Error(payload.error || "A operação não pôde ser concluída.");
  }
  return payload as T;
}

export const api = {
  authConfig: () => request<AuthConfig>("/api/auth/config"),
  authMe: () => request<{ authenticated: boolean; user: AuthUser | null }>("/api/auth/me"),
  googleLogin: (credential: string) =>
    request<{ authenticated: boolean; user: AuthUser }>("/api/auth/google", {
      method: "POST",
      body: JSON.stringify({ credential }),
    }),
  logout: () =>
    request<{ authenticated: boolean }>("/api/auth/logout", {
      method: "POST",
      body: "{}",
    }),
  health: () => request<HealthResponse>("/api/health"),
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

