import type { ItemStatus, RunStatus } from "../types";

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(value));
}

export const itemStatusLabel: Record<ItemStatus, string> = {
  pending: "Pendente",
  running: "Em consulta",
  success: "Concluído",
  no_result: "Sem resultado",
  error: "Erro",
};

export const runStatusLabel: Record<RunStatus, string> = {
  queued: "Na fila",
  running: "Em andamento",
  completed: "Concluída",
  failed: "Falhou",
};

export function resultSummary(result: unknown): string {
  if (result === null || result === undefined) return "Nenhum resultado retornado";
  if (Array.isArray(result)) return `${result.length} item(ns) retornado(s)`;
  if (typeof result === "object") return `${Object.keys(result).length} campo(s) retornado(s)`;
  return String(result).slice(0, 80);
}

