import {
  ArrowDownUp,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSearch,
  LoaderCircle,
  Search,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { ResultDetailModal } from "../components/ResultDetailModal";
import { StatusBadge } from "../components/StatusBadge";
import { api } from "../lib/api";
import { formatDate, itemStatusLabel, resultSummary, runStatusLabel } from "../lib/format";
import type { ConsultationItem, ConsultationRun, ItemStatus, ToastMessage } from "../types";

interface ResultsProps {
  refreshKey: number;
  notify: (toast: Omit<ToastMessage, "id">) => void;
}

type SortKey = "process_number" | "status" | "queried_at";

export function Results({ refreshKey, notify }: ResultsProps) {
  const [items, setItems] = useState<ConsultationItem[]>([]);
  const [runs, setRuns] = useState<ConsultationRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | ItemStatus>("all");
  const [sort, setSort] = useState<SortKey>("queried_at");
  const [ascending, setAscending] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<ConsultationItem | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([api.listResults(), api.listRuns()])
      .then(([resultItems, resultRuns]) => {
        if (!active) return;
        setItems(resultItems);
        setRuns(resultRuns);
      })
      .catch((error) => {
        if (active) notify({ type: "error", title: "Falha ao carregar resultados", message: error.message });
      })
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [refreshKey, notify]);

  useEffect(() => setPage(1), [search, status, pageSize]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return items
      .filter((item) => status === "all" || item.status === status)
      .filter((item) => !query || item.process_number.toLowerCase().includes(query))
      .sort((left, right) => {
        const leftValue = String(left[sort] ?? "");
        const rightValue = String(right[sort] ?? "");
        return leftValue.localeCompare(rightValue) * (ascending ? 1 : -1);
      });
  }, [items, search, status, sort, ascending]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);

  function changeSort(next: SortKey) {
    if (sort === next) setAscending((value) => !value);
    else {
      setSort(next);
      setAscending(true);
    }
  }

  async function exportResults() {
    if (!filtered.length || exporting) return;
    setExporting(true);
    try {
      const [xlsx, { buildConsultationWorkbook }] = await Promise.all([
        import("xlsx"), import("../lib/consultationExport"),
      ]);
      const workbook = buildConsultationWorkbook(xlsx, filtered);
      xlsx.writeFileXLSX(workbook, `consultas-juris-sc-${new Date().toISOString().slice(0, 10)}.xlsx`);
      notify({ type: "success", title: "Detalhes exportados", message: `${filtered.length} consulta(s) incluída(s).` });
    } catch (error) {
      notify({
        type: "error",
        title: "Não foi possível exportar os detalhes",
        message: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className="results-layout">
      <section className="surface-panel run-history-panel">
        <div className="section-header">
          <div><h2>Execuções recentes</h2><p>Cada importação fica registrada no banco local.</p></div>
          <span className="record-count">{runs.length} {runs.length === 1 ? "execução" : "execuções"}</span>
        </div>
        <div className="run-history-list">
          {runs.slice(0, 4).map((run) => (
            <div className="history-row" key={run.id}>
              <div className="history-file"><FileSearch size={18} /><div><strong>{run.file_name}</strong><span>{formatDate(run.created_at)}</span></div></div>
              <span>{run.total} processo(s)</span>
              <span>{run.success_count + run.no_result_count} concluído(s)</span>
              <span>{run.error_count} erro(s)</span>
              <StatusBadge status={run.status} />
            </div>
          ))}
          {!runs.length && !loading && <div className="compact-empty"><FileSearch size={25} /><span>Nenhuma execução registrada.</span></div>}
        </div>
      </section>

      <section className="surface-panel results-panel">
        <div className="section-header results-heading">
          <div><h2>Processos consultados</h2><p>Pesquise, filtre e abra apenas os dados realmente retornados.</p></div>
          <button className="button secondary" onClick={() => void exportResults()} disabled={loading || !filtered.length || exporting}>
            {exporting ? <LoaderCircle size={17} className="spin" /> : <Download size={17} />}
            {exporting ? "Exportando…" : "Exportar detalhes para Excel"}
          </button>
        </div>
        <div className="table-toolbar">
          <label className="search-field"><Search size={18} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Pesquisar por número do processo" /></label>
          <label className="filter-field">Status<select value={status} onChange={(event) => setStatus(event.target.value as "all" | ItemStatus)}><option value="all">Todos</option>{Object.entries(itemStatusLabel).map(([value, label]) => <option value={value} key={value}>{label}</option>)}</select></label>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <SortableHeader label="Número do processo" column="process_number" current={sort} onSort={changeSort} />
                <SortableHeader label="Status" column="status" current={sort} onSort={changeSort} />
                <th>Informações do processo</th>
                <SortableHeader label="Data da consulta" column="queried_at" current={sort} onSort={changeSort} />
                <th>Resultado</th><th className="action-column">Ação</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <tr className="empty-row"><td colSpan={6}><LoaderCircle className="spin" size={27} /><strong>Carregando resultados</strong></td></tr> : !visible.length ? <tr className="empty-row"><td colSpan={6}><FileSearch size={28} /><strong>Nenhum resultado encontrado</strong><span>{items.length ? "Tente ajustar os filtros." : "As consultas reais aparecerão aqui após a primeira execução."}</span></td></tr> : visible.map((item) => (
                <tr key={item.id}>
                  <td className="process-cell">{item.process_number}</td>
                  <td><StatusBadge status={item.status} /></td>
                  <td className="muted-cell">{item.file_name || "Arquivo não informado"}</td>
                  <td>{formatDate(item.queried_at)}</td>
                  <td className="muted-cell">{item.error_message || resultSummary(item.result)}</td>
                  <td className="action-column"><button className="table-action" onClick={() => setSelected(item)} aria-label={`Ver detalhes de ${item.process_number}`}><Eye size={17} /> Detalhes</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="pagination-bar">
          <label>Registros por página<select value={pageSize} onChange={(event) => setPageSize(Number(event.target.value))}><option>10</option><option>25</option><option>50</option></select></label>
          <span>{filtered.length ? `${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} de ${filtered.length}` : "0 registros"}</span>
          <div><button className="icon-button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)} aria-label="Página anterior"><ChevronLeft size={18} /></button><span>Página {page} de {pageCount}</span><button className="icon-button" disabled={page >= pageCount} onClick={() => setPage((value) => value + 1)} aria-label="Próxima página"><ChevronRight size={18} /></button></div>
        </div>
      </section>
      {selected && <ResultDetailModal item={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

function SortableHeader({ label, column, current, onSort }: { label: string; column: SortKey; current: SortKey; onSort: (column: SortKey) => void }) {
  return <th><button className={`sort-button ${current === column ? "active" : ""}`} onClick={() => onSort(column)}>{label}<ArrowDownUp size={14} /></button></th>;
}

