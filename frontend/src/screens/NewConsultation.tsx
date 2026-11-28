import {
  AlertTriangle,
  Check,
  CircleX,
  FileSpreadsheet,
  LoaderCircle,
  Play,
  RotateCcw,
  Table2,
  UploadCloud,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { analyzeColumn, parseSpreadsheet } from "../lib/processes";
import type {
  ConsultationRun,
  HealthResponse,
  ParsedSpreadsheet,
  ToastMessage,
  ViewName,
} from "../types";
import { StatusBadge } from "../components/StatusBadge";

interface NewConsultationProps {
  health: HealthResponse | null;
  notify: (toast: Omit<ToastMessage, "id">) => void;
  onNavigate: (view: ViewName) => void;
  onDataChanged: () => void;
}

export function NewConsultation({
  health,
  notify,
  onNavigate,
  onDataChanged,
}: NewConsultationProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const completionNotified = useRef<string | null>(null);
  const [parsed, setParsed] = useState<ParsedSpreadsheet | null>(null);
  const [reading, setReading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [run, setRun] = useState<ConsultationRun | null>(null);
  const [starting, setStarting] = useState(false);

  const counts = useMemo(() => {
    const entries = parsed?.entries ?? [];
    return {
      total: entries.length,
      valid: entries.filter((entry) => entry.kind === "valid").length,
      invalid: entries.filter((entry) => entry.kind === "invalid").length,
      duplicate: entries.filter((entry) => entry.kind === "duplicate").length,
    };
  }, [parsed]);

  useEffect(() => {
    if (!run || !["queued", "running"].includes(run.status)) return;
    const timer = window.setInterval(async () => {
      try {
        const updated = await api.getRun(run.id);
        setRun(updated);
        if (["completed", "failed"].includes(updated.status)) onDataChanged();
      } catch {
        window.clearInterval(timer);
      }
    }, 800);
    return () => window.clearInterval(timer);
  }, [run?.id, run?.status, onDataChanged]);

  useEffect(() => {
    if (!run || !["completed", "failed"].includes(run.status)) return;
    if (completionNotified.current === run.id) return;
    completionNotified.current = run.id;
    notify({
      type: run.status === "completed" ? "success" : "error",
      title: run.status === "completed" ? "Consulta concluída" : "Execução interrompida",
      message:
        run.status === "completed"
          ? `${run.success_count} com resultado, ${run.no_result_count} sem resultado e ${run.error_count} com erro.`
          : run.general_error || undefined,
    });
  }, [run, notify]);

  async function loadFile(file: File) {
    setReading(true);
    setRun(null);
    try {
      const spreadsheet = await parseSpreadsheet(file);
      setParsed(spreadsheet);
      if (spreadsheet.selectedColumn === null) {
        notify({
          type: "info",
          title: "Selecione a coluna",
          message: "Não foi possível identificar automaticamente onde estão os processos.",
        });
      } else {
        const valid = spreadsheet.entries.filter((entry) => entry.kind === "valid").length;
        notify({
          type: valid ? "success" : "error",
          title: valid ? "Arquivo carregado" : "Nenhum processo válido",
          message: `${spreadsheet.entries.length} linha(s) analisada(s).`,
        });
      }
    } catch (error) {
      setParsed(null);
      notify({ type: "error", title: "Não foi possível ler o arquivo", message: String(error instanceof Error ? error.message : error) });
    } finally {
      setReading(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  }

  function selectColumn(value: string) {
    if (!parsed) return;
    const selectedColumn = Number(value);
    setParsed({
      ...parsed,
      selectedColumn,
      autoDetected: false,
      entries: analyzeColumn(parsed.rows, selectedColumn, parsed.dataStartIndex),
    });
  }

  async function startConsultation() {
    if (!parsed || counts.valid === 0 || !health?.integration.available) return;
    setStarting(true);
    try {
      const validEntries = parsed.entries.filter(
        (entry) => entry.kind === "valid" && entry.processNumber,
      );
      const created = await api.createRun(
        parsed.fileName,
        validEntries.map((entry) => ({
          row_number: entry.row,
          process_number: entry.processNumber!,
        })),
      );
      const started = await api.startRun(created.id);
      setRun(started);
      notify({
        type: "info",
        title: "Consultas iniciadas",
        message: `${validEntries.length} processo(s) serão consultados em sequência.`,
      });
      onDataChanged();
    } catch (error) {
      notify({
        type: "error",
        title: "Não foi possível iniciar",
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setStarting(false);
    }
  }

  const completed = run ? run.success_count + run.no_result_count + run.error_count : 0;
  const progress = run?.total ? Math.round((completed / run.total) * 100) : 0;

  if (run) {
    return (
      <section className="run-panel surface-panel">
        <div className="run-panel-header">
          <div>
            <span className="section-caption">Execução {run.id.slice(0, 8)}</span>
            <h2>{run.status === "completed" ? "Consultas concluídas" : "Consultas em andamento"}</h2>
            <p>{run.file_name}</p>
          </div>
          <StatusBadge status={run.status} />
        </div>
        <div className="progress-hero">
          <div className="progress-orbit">
            <span>{progress}%</span>
            <small>concluído</small>
          </div>
          <div className="progress-copy">
            <strong>
              {run.current_process ||
                (run.status === "completed" ? "Todos os processos foram tratados" : "Preparando a fila")}
            </strong>
            <p>
              {run.status === "running"
                ? "O script está processando um processo por vez. Você pode sair desta tela sem perder o histórico."
                : "Os retornos reais do script já estão disponíveis na tela de resultados."}
            </p>
            <div className="progress-track" aria-label={`${progress}% concluído`}>
              <span style={{ width: `${progress}%` }} />
            </div>
            <small>
              {completed} de {run.total} processados
            </small>
          </div>
        </div>
        <div className="run-stat-grid">
          <div><Check size={18} /><span>Com resultado</span><strong>{run.success_count}</strong></div>
          <div><Table2 size={18} /><span>Sem resultado</span><strong>{run.no_result_count}</strong></div>
          <div><CircleX size={18} /><span>Com erro</span><strong>{run.error_count}</strong></div>
          <div><LoaderCircle size={18} /><span>Pendentes</span><strong>{Math.max(0, run.total - completed)}</strong></div>
        </div>
        {run.general_error && <div className="inline-alert danger">{run.general_error}</div>}
        <div className="panel-actions">
          <button
            className="button secondary"
            onClick={() => {
              setRun(null);
              setParsed(null);
            }}
          >
            <RotateCcw size={17} /> Nova importação
          </button>
          <button className="button primary" onClick={() => onNavigate("results")}>
            Ver resultados
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className="new-query-layout">
      {!health?.integration.available && (
        <div className="inline-alert warning full-width">
          <AlertTriangle size={20} />
          <div>
            <strong>Script de consulta ainda não conectado</strong>
            <p>{health?.integration.detail || "Inicie a API local para verificar a integração."}</p>
          </div>
        </div>
      )}

      <section className="upload-panel surface-panel">
        <div
          className={`dropzone ${dragging ? "dragging" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragging(false);
            const file = event.dataTransfer.files[0];
            if (file) void loadFile(file);
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void loadFile(file);
            }}
          />
          <div className="upload-icon">
            {reading ? <LoaderCircle className="spin" size={30} /> : <UploadCloud size={31} />}
          </div>
          <h2>{parsed ? parsed.fileName : "Arraste sua planilha aqui"}</h2>
          <p>{parsed ? `${counts.total} linha(s) analisada(s)` : "XLSX, XLS ou CSV • até 10 MB"}</p>
          <button
            className="button primary"
            onClick={() => inputRef.current?.click()}
            disabled={reading}
          >
            {parsed ? "Trocar arquivo" : "Selecionar arquivo"}
          </button>
        </div>
      </section>

      <aside className="getting-started surface-panel">
        <h2>Antes de começar</h2>
        <ol>
          <li><span>1</span><p>Prepare uma planilha com os números de processos do TJSC.</p></li>
          <li><span>2</span><p>Importe o arquivo em formato XLSX, XLS ou CSV.</p></li>
          <li><span>3</span><p>Confira todos os registros ignorados antes de consultar.</p></li>
        </ol>
      </aside>

      {parsed && parsed.selectedColumn === null && (
        <section className="column-picker surface-panel full-width">
          <div>
            <h2>Onde estão os números dos processos?</h2>
            <p>Escolha a coluna correta para continuar a validação.</p>
          </div>
          <label>
            Coluna da planilha
            <select defaultValue="" onChange={(event) => selectColumn(event.target.value)}>
              <option value="" disabled>Selecione uma coluna</option>
              {parsed.headers.map((header, index) => (
                <option value={index} key={`${header}-${index}`}>{header}</option>
              ))}
            </select>
          </label>
        </section>
      )}

      <section className="summary-strip surface-panel full-width" aria-label="Resumo da importação">
        <SummaryMetric icon={Table2} label="Linhas encontradas" value={parsed ? counts.total : null} tone="blue" />
        <SummaryMetric icon={Check} label="Processos válidos" value={parsed ? counts.valid : null} tone="green" />
        <SummaryMetric icon={CircleX} label="Inválidos" value={parsed ? counts.invalid : null} tone="red" />
        <SummaryMetric icon={AlertTriangle} label="Duplicados" value={parsed ? counts.duplicate : null} tone="amber" />
      </section>

      <section className="preview-panel surface-panel full-width">
        <div className="section-header">
          <div>
            <h2>Prévia da importação</h2>
            <p>Todos os registros permanecem visíveis, inclusive vazios, inválidos e repetidos.</p>
          </div>
          {parsed?.selectedColumn !== null && parsed && (
            <label className="inline-select">
              Coluna
              <select value={parsed.selectedColumn ?? ""} onChange={(event) => selectColumn(event.target.value)}>
                {parsed.headers.map((header, index) => (
                  <option value={index} key={`${header}-${index}`}>{header}</option>
                ))}
              </select>
            </label>
          )}
        </div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Linha</th><th>Número do processo</th><th>Validação</th><th>Motivo</th></tr></thead>
            <tbody>
              {!parsed?.entries.length ? (
                <tr className="empty-row"><td colSpan={4}><FileSpreadsheet size={28} /><strong>Nenhum arquivo importado</strong><span>A prévia aparecerá aqui após a leitura da planilha.</span></td></tr>
              ) : (
                parsed.entries.slice(0, 100).map((entry) => (
                  <tr key={`${entry.row}-${entry.raw}`}>
                    <td>{entry.row}</td>
                    <td className="process-cell">{entry.processNumber || entry.raw || "—"}</td>
                    <td><StatusBadge status={entry.kind} /></td>
                    <td className="muted-cell">{entry.reason}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {parsed && parsed.entries.length > 100 && <p className="table-note">Exibindo as primeiras 100 linhas. Todas serão consideradas no processamento.</p>}
        <div className="panel-actions">
          <button className="button secondary" disabled={!parsed} onClick={() => setParsed(null)}>Limpar</button>
          <button
            className="button primary"
            disabled={!parsed || counts.valid === 0 || !health?.integration.available || starting}
            onClick={() => void startConsultation()}
            title={!health?.integration.available ? "Configure o script no backend para consultar" : undefined}
          >
            {starting ? <LoaderCircle className="spin" size={17} /> : <Play size={17} />}
            Iniciar consultas
          </button>
        </div>
      </section>
    </div>
  );
}

function SummaryMetric({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Table2;
  label: string;
  value: number | null;
  tone: string;
}) {
  return (
    <div className="summary-metric">
      <span className={`metric-icon ${tone}`}><Icon size={21} /></span>
      <div><span>{label}</span><strong>{value ?? "—"}</strong></div>
    </div>
  );
}
