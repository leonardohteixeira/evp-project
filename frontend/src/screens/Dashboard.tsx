import {
  AlertCircle,
  CalendarClock,
  CheckCircle2,
  CircleDashed,
  Database,
  FileSearch,
  Inbox,
  LoaderCircle,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import { formatDate } from "../lib/format";
import type { ConsultationRun, DashboardData, ToastMessage } from "../types";

interface DashboardProps {
  refreshKey: number;
  notify: (toast: Omit<ToastMessage, "id">) => void;
}

const emptyDashboard: DashboardData = {
  imported: 0,
  success: 0,
  no_result: 0,
  errors: 0,
  runs: 0,
  pending: 0,
  last_execution: null,
};

export function Dashboard({ refreshKey, notify }: DashboardProps) {
  const [data, setData] = useState(emptyDashboard);
  const [runs, setRuns] = useState<ConsultationRun[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([api.dashboard(), api.listRuns()])
      .then(([dashboard, history]) => {
        if (!active) return;
        setData(dashboard);
        setRuns(history);
      })
      .catch((error) => active && notify({ type: "error", title: "Falha ao carregar o dashboard", message: error.message }))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [refreshKey, notify]);

  const processed = data.success + data.no_result + data.errors;
  const distribution = useMemo(() => [
    { label: "Com resultado", value: data.success, tone: "success" },
    { label: "Sem resultado", value: data.no_result, tone: "neutral" },
    { label: "Com erro", value: data.errors, tone: "danger" },
  ], [data]);

  return (
    <div className="dashboard-layout">
      <section className="dashboard-metrics">
        <MetricCard icon={Database} label="Processos importados" value={data.imported} tone="blue" />
        <MetricCard icon={CheckCircle2} label="Com resultado" value={data.success} tone="green" />
        <MetricCard icon={Inbox} label="Sem resultado" value={data.no_result} tone="slate" />
        <MetricCard icon={AlertCircle} label="Com erro" value={data.errors} tone="red" />
        <MetricCard icon={CircleDashed} label="Pendentes" value={data.pending} tone="amber" />
      </section>

      <section className="surface-panel distribution-panel">
        <div className="section-header"><div><h2>Distribuição dos resultados</h2><p>Baseada apenas nas consultas armazenadas.</p></div><span className="record-count">{processed} processados</span></div>
        {loading ? <div className="chart-empty"><LoaderCircle className="spin" size={28} /><span>Carregando indicadores</span></div> : processed === 0 ? <div className="chart-empty"><FileSearch size={30} /><strong>Ainda não há dados para comparar</strong><span>Importe uma planilha e execute a primeira consulta.</span></div> : <div className="distribution-chart">
          <div className="stacked-bar">{distribution.map((item) => <span key={item.label} className={item.tone} style={{ width: `${(item.value / processed) * 100}%` }} />)}</div>
          <div className="chart-legend">{distribution.map((item) => <div key={item.label}><span className={`legend-dot ${item.tone}`} /><div><span>{item.label}</span><strong>{item.value}</strong></div><small>{Math.round((item.value / processed) * 100)}%</small></div>)}</div>
        </div>}
      </section>

      <aside className="surface-panel last-run-panel">
        <div className="section-header"><div><h2>Atividade</h2><p>Resumo do ambiente local.</p></div></div>
        <div className="activity-stat"><CalendarClock size={21} /><div><span>Última execução</span><strong>{formatDate(data.last_execution)}</strong></div></div>
        <div className="activity-stat"><Database size={21} /><div><span>Execuções salvas</span><strong>{data.runs}</strong></div></div>
        <div className="storage-note"><span className="integration-dot online" /><p>O histórico está persistido em SQLite e permanece disponível após atualizar a página.</p></div>
      </aside>

      <section className="surface-panel recent-panel">
        <div className="section-header"><div><h2>Histórico recente</h2><p>Últimas importações registradas neste computador.</p></div></div>
        <div className="table-scroll">
          <table>
            <thead><tr><th>Arquivo</th><th>Data</th><th>Processos</th><th>Sucessos</th><th>Erros</th><th>Status</th></tr></thead>
            <tbody>{!runs.length ? <tr className="empty-row"><td colSpan={6}><FileSearch size={27} /><strong>Nenhuma execução registrada</strong></td></tr> : runs.slice(0, 6).map((run) => <tr key={run.id}><td><strong>{run.file_name}</strong></td><td>{formatDate(run.created_at)}</td><td>{run.total}</td><td>{run.success_count + run.no_result_count}</td><td>{run.error_count}</td><td><StatusBadge status={run.status} /></td></tr>)}</tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function MetricCard({ icon: Icon, label, value, tone }: { icon: typeof Database; label: string; value: number; tone: string }) {
  return <div className="metric-card surface-panel"><span className={`metric-icon ${tone}`}><Icon size={21} /></span><div><span>{label}</span><strong>{value.toLocaleString("pt-BR")}</strong></div></div>;
}

