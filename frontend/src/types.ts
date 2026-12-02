export interface AuthConfig {
  required: boolean;
  configured: boolean;
  clientId: string;
}

export interface AuthUser {
  email: string;
}

export type ViewName = "new" | "results" | "dashboard";

export type ValidationKind = "valid" | "invalid" | "duplicate";

export interface ProcessEntry {
  row: number;
  raw: string;
  processNumber: string | null;
  kind: ValidationKind;
  reason: string;
}

export interface ParsedSpreadsheet {
  fileName: string;
  headers: string[];
  rows: unknown[][];
  dataStartIndex: number;
  selectedColumn: number | null;
  autoDetected: boolean;
  entries: ProcessEntry[];
}

export type ItemStatus = "pending" | "running" | "success" | "no_result" | "error";
export type RunStatus = "queued" | "running" | "completed" | "failed";

export interface ConsultationItem {
  id: number;
  run_id: string;
  row_number: number;
  process_number: string;
  status: ItemStatus;
  queried_at: string | null;
  result: unknown;
  error_message: string | null;
  file_name?: string;
  run_created_at?: string;
}

export interface ConsultationRun {
  id: string;
  file_name: string;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  status: RunStatus;
  total: number;
  success_count: number;
  no_result_count: number;
  error_count: number;
  current_process: string | null;
  general_error: string | null;
  items?: ConsultationItem[];
}

export interface HealthResponse {
  ok: boolean;
  integration: {
    available: boolean;
    detail: string;
  };
}

export interface DashboardData {
  imported: number;
  success: number;
  no_result: number;
  errors: number;
  runs: number;
  pending: number;
  last_execution: string | null;
}

export interface ToastMessage {
  id: number;
  type: "success" | "error" | "info";
  title: string;
  message?: string;
}

