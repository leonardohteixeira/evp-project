import type { WorkBook } from "xlsx";
import type { ConsultationItem } from "../types";
import { formatDate, itemStatusLabel } from "./format";

type Cell = string | number | boolean | null;
type Table = { headers: string[]; rows: Cell[][] };
type DetailWriter = (path: string, value: unknown) => void;

const generalFields = {
  num_processo: "Número retornado pelo eproc",
  classe: "Classe",
  competencia: "Competência",
  autuacao: "Autuação",
  situacao: "Situação do processo",
  orgao_julgador: "Órgão julgador",
  magistrado: "Magistrado",
  valor_causa: "Valor da causa",
};
const partyFields = { papel: "Papel da parte", nome: "Nome", documento: "CPF/CNPJ", tipo_pessoa: "Tipo de pessoa" };
const representativeFields = { nome: "Representante", oab: "OAB", tipo: "Tipo de representante" };
const eventFields = { evento: "Evento", data_hora: "Data e hora", descricao: "Descrição", usuario: "Usuário" };
const documentFields = { nome: "Documento", url: "Link do documento" };
const identifiers = ["Número do processo", "ID da consulta"];
const excelTextLimit = 32767;

function table(...headers: string[]): Table {
  return { headers, rows: [] };
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
}

function list(value: unknown): unknown[] | undefined {
  return Array.isArray(value) ? value : undefined;
}

function isCell(value: unknown): value is Cell {
  return value === null || ["string", "number", "boolean"].includes(typeof value);
}

function fields(
  value: Record<string, unknown> | undefined,
  columns: Record<string, string>,
  addDetail: DetailWriter,
  exportedLists: string[] = [],
): Cell[] {
  for (const [key, entry] of Object.entries(value ?? {})) {
    if (!exportedLists.includes(key) && !(Object.hasOwn(columns, key) && isCell(entry))) {
      addDetail(key, entry);
    }
  }
  return Object.keys(columns).map((key) => {
    const entry = value?.[key];
    return isCell(entry) ? entry : null;
  });
}

function scoped(addDetail: DetailWriter, path: string): DetailWriter {
  return (key, value) => addDetail(`${path} › ${key}`, value);
}

function addDetailRows(rows: Cell[][], context: Cell[], path: string, value: unknown) {
  if (isCell(value)) {
    rows.push([...context, path, value]);
    return;
  }
  const children = list(value);
  if (children) {
    children.forEach((child, index) => addDetailRows(rows, context, `${path} › ${index + 1}`, child));
    return;
  }
  for (const [key, child] of Object.entries(record(value) ?? {})) {
    addDetailRows(rows, context, `${path} › ${key}`, child);
  }
}

function buildTables(items: ConsultationItem[]) {
  const processes = table(...identifiers, "ID da execução", "Arquivo", "Linha de origem", "Data da consulta",
    "Status da consulta", ...Object.values(generalFields), "Total de eventos", "Erro da consulta");
  const subjects = table(...identifiers, "Ordem do assunto", "Assunto");
  const parties = table(...identifiers, "Polo", "Ordem da parte", ...Object.values(partyFields));
  const representatives = table(...identifiers, "Polo", "Ordem da parte", "Parte representada", ...Object.values(representativeFields));
  const events = table(...identifiers, "Ordem do evento", ...Object.values(eventFields));
  const documents = table(...identifiers, "Ordem do evento", "Evento", ...Object.values(documentFields));
  const additional = table(...identifiers, "Campo", "Valor");

  for (const item of items) {
    const context = [item.process_number, item.id];
    const addDetail: DetailWriter = (path, value) => addDetailRows(additional.rows, context, path, value);
    const result = record(item.result);
    const general = record(result?.dados_gerais);
    const subjectList = list(general?.assuntos);
    const partyGroups = record(result?.partes);
    const eventList = list(result?.eventos);
    const excluded = [general && "dados_gerais", partyGroups && "partes", eventList && "eventos"];
    const [totalEvents] = fields(result, { total_eventos: "Total de eventos" }, addDetail,
      excluded.filter((key): key is string => typeof key === "string"));
    if (!result && item.result !== null) addDetail("Resultado", item.result);

    processes.rows.push([
      ...context, item.run_id, item.file_name ?? null, item.row_number,
      item.queried_at ? formatDate(item.queried_at) : null, itemStatusLabel[item.status],
      ...fields(general, generalFields, scoped(addDetail, "Dados gerais"), subjectList ? ["assuntos"] : []),
      totalEvents, item.error_message,
    ]);

    subjectList?.forEach((subject, index) => {
      if (isCell(subject)) subjects.rows.push([...context, index + 1, subject]);
      else addDetail(`Assuntos › ${index + 1}`, subject);
    });

    for (const [key, group] of Object.entries(partyGroups ?? {})) {
      const pole = key === "polo_ativo" ? "Ativo" : key === "polo_passivo" ? "Passivo" : key;
      if (!Array.isArray(group)) {
        addDetail(`Partes › ${pole}`, group);
        continue;
      }
      group.forEach((entry, index) => {
        const party = record(entry);
        const path = `Partes › ${pole} › ${index + 1}`;
        if (!party) return addDetail(path, entry);
        const partyContext = [...context, pole, index + 1];
        const reps = list(party.representantes);
        const values = fields(party, partyFields, scoped(addDetail, path), reps ? ["representantes"] : []);
        parties.rows.push([...partyContext, ...values]);
        reps?.forEach((entry, repIndex) => {
          const representative = record(entry);
          const repPath = `${path} › Representantes › ${repIndex + 1}`;
          if (!representative) return addDetail(repPath, entry);
          const values = fields(representative, representativeFields, scoped(addDetail, repPath));
          representatives.rows.push([...partyContext, isCell(party.nome) ? party.nome : null, ...values]);
        });
      });
    }

    eventList?.forEach((entry, index) => {
      const event = record(entry);
      const path = `Eventos › ${index + 1}`;
      if (!event) return addDetail(path, entry);
      const eventContext = [...context, index + 1];
      const docs = list(event.documentos);
      const values = fields(event, eventFields, scoped(addDetail, path), docs ? ["documentos"] : []);
      events.rows.push([...eventContext, ...values]);
      docs?.forEach((entry, docIndex) => {
        const document = record(entry);
        const docPath = `${path} › Documentos › ${docIndex + 1}`;
        if (!document) return addDetail(docPath, entry);
        const values = fields(document, documentFields, scoped(addDetail, docPath));
        documents.rows.push([...eventContext, isCell(event.evento) ? event.evento : null, ...values]);
      });
    });
  }

  return {
    Processos: processes, Assuntos: subjects, Partes: parties, Representantes: representatives,
    Eventos: events, Documentos: documents, "Detalhes adicionais": additional,
  };
}

function splitExcelText(value: string): string[] {
  const pieces = [];
  let start = 0;
  while (start < value.length) {
    let end = Math.min(start + excelTextLimit, value.length);
    const lastUnit = value.charCodeAt(end - 1);
    if (end < value.length && lastUnit >= 0xd800 && lastUnit <= 0xdbff) end -= 1;
    pieces.push(value.slice(start, end));
    start = end;
  }
  return pieces;
}

export function buildConsultationWorkbook(xlsx: typeof import("xlsx"), items: ConsultationItem[]): WorkBook {
  const workbook = xlsx.utils.book_new();
  const longTexts = table("Aba", "Célula", "Trecho", "Texto");

  function append(name: string, { headers, rows }: Table) {
    const worksheet = xlsx.utils.aoa_to_sheet([headers, ...rows]);
    const widths = headers.map((header) => header.length + 2);
    rows.forEach((row, rowIndex) => row.forEach((value, columnIndex) => {
      widths[columnIndex] = Math.max(widths[columnIndex], Math.min(58, String(value ?? "").length + 2));
      if (typeof value !== "string" || value.length <= excelTextLimit) return;
      const ref = xlsx.utils.encode_cell({ r: rowIndex + 1, c: columnIndex });
      const pieces = splitExcelText(value);
      worksheet[ref] = { t: "s", v: pieces[0] };
      pieces.forEach((piece, index) => longTexts.rows.push([name, ref, index + 1, piece]));
    }));
    worksheet["!cols"] = widths.map((wch) => ({ wch }));
    if (rows.length && worksheet["!ref"]) worksheet["!autofilter"] = { ref: worksheet["!ref"] };
    xlsx.utils.book_append_sheet(workbook, worksheet, name);
  }

  for (const [name, sheet] of Object.entries(buildTables(items))) {
    if (name === "Processos" || sheet.rows.length) append(name, sheet);
  }
  if (longTexts.rows.length) append("Textos longos", longTexts);
  return workbook;
}
