import type {
  ConsultationItem,
  ConsultationRun,
  DashboardData,
  HealthResponse,
} from "../types";

const API_ROOT = import.meta.env.VITE_API_URL ?? "";

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_ROOT}${path}`, {
      ...init,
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

