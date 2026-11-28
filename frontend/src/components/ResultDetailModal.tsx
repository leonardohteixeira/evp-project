import { AlertCircle, CalendarDays, FileJson, Hash, X } from "lucide-react";
import { formatDate } from "../lib/format";
import type { ConsultationItem } from "../types";
import { StatusBadge } from "./StatusBadge";

function humanize(key: string) {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/^./, (letter) => letter.toUpperCase());
}

function ResultValue({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined || value === "") {
    return <span className="empty-value">Não informado</span>;
  }
  if (Array.isArray(value)) {
    if (!value.length) return <span className="empty-value">Lista vazia</span>;
    return (
      <div className="result-list">
        {value.map((item, index) => (
          <div className="result-list-item" key={index}>
            <span className="result-index">{index + 1}</span>
            <ResultValue value={item} depth={depth + 1} />
          </div>
        ))}
      </div>
    );
  }
  if (typeof value === "object") {
    return (
      <dl className={`result-object ${depth > 0 ? "nested" : ""}`}>
        {Object.entries(value as Record<string, unknown>).map(([key, item]) => (
          <div className="result-field" key={key}>
            <dt>{humanize(key)}</dt>
            <dd>
              <ResultValue value={item} depth={depth + 1} />
            </dd>
          </div>
        ))}
      </dl>
    );
  }
  if (typeof value === "boolean") return <span>{value ? "Sim" : "Não"}</span>;
  return <span>{String(value)}</span>;
}

interface ResultDetailModalProps {
  item: ConsultationItem;
  onClose: () => void;
}

export function ResultDetailModal({ item, onClose }: ResultDetailModalProps) {
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        className="detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="detail-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="modal-header">
          <div>
            <span className="modal-label">Detalhes da consulta</span>
            <h2 id="detail-title">{item.process_number}</h2>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Fechar detalhes">
            <X size={20} />
          </button>
        </header>

        <div className="detail-summary">
          <div>
            <Hash size={17} />
            <span>Linha de origem</span>
            <strong>{item.row_number}</strong>
          </div>
          <div>
            <CalendarDays size={17} />
            <span>Data da consulta</span>
            <strong>{formatDate(item.queried_at)}</strong>
          </div>
          <div>
            <FileJson size={17} />
            <span>Status</span>
            <StatusBadge status={item.status} />
          </div>
        </div>

        <div className="modal-body">
          {item.error_message ? (
            <div className="detail-error">
              <AlertCircle size={20} />
              <div>
                <strong>Falha informada pelo processamento</strong>
                <p>{item.error_message}</p>
              </div>
            </div>
          ) : item.result === null ? (
            <div className="modal-empty">
              <FileJson size={34} />
              <h3>Nenhum dado retornado</h3>
              <p>O script não devolveu informações para este processo.</p>
            </div>
          ) : (
            <div className="result-content">
              <h3>Informações retornadas pelo script</h3>
              <ResultValue value={item.result} />
            </div>
          )}
        </div>
      </section>
    </div>
  );
}

