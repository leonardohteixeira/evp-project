import { describe, expect, it } from "vitest";
import * as xlsx from "xlsx";
import type { ConsultationItem } from "../types";
import { buildConsultationWorkbook } from "./consultationExport";

const processNumber = "0306812-59.2016.8.24.0008";

function consultation(overrides: Partial<ConsultationItem> = {}): ConsultationItem {
  return {
    id: 12,
    run_id: "execucao-1",
    row_number: 2,
    process_number: processNumber,
    status: "success",
    queried_at: "2026-12-02T16:00:00Z",
    result: null,
    error_message: null,
    file_name: "processos.xlsx",
    ...overrides,
  };
}

function exportAndRead(items: ConsultationItem[]) {
  const workbook = buildConsultationWorkbook(xlsx, items);
  return xlsx.read(xlsx.writeXLSX(workbook, { type: "array" }), { type: "array" });
}

function rows(workbook: xlsx.WorkBook, name: string) {
  return xlsx.utils.sheet_to_json<Record<string, unknown>>(workbook.Sheets[name]);
}

describe("exportação detalhada da consulta", () => {
  it("salva os detalhes do eproc em abas vinculadas à consulta", () => {
    const result = {
      dados_gerais: { classe: "Execução", valor_causa: "R$ 200,00", assuntos: ["Contratos", "Cobrança"] },
      partes: {
        polo_ativo: [{ nome: "Parte A", documento: "00012345678", representantes: [{ nome: "Advogada A", oab: "SC00001" }] }],
        polo_passivo: [{ nome: "Parte B", representantes: [] }],
      },
      total_eventos: 2,
      eventos: [
        { evento: "002", descricao: "Decisão", documentos: [{ nome: "Doc A", url: "https://example.test/doc-a" }] },
        { evento: "001", descricao: "Distribuição", documentos: [] },
      ],
    };
    const workbook = exportAndRead([consultation({ result }), consultation({ id: 27, result })]);
    expect(workbook.SheetNames).toEqual(["Processos", "Assuntos", "Partes", "Representantes", "Eventos", "Documentos"]);
    expect(rows(workbook, "Processos")).toHaveLength(2);
    expect(rows(workbook, "Processos")[0]).toMatchObject({
      "Número do processo": processNumber, "ID da consulta": 12, Classe: "Execução", "Valor da causa": "R$ 200,00", "Total de eventos": 2,
    });
    expect(rows(workbook, "Processos")[0]).not.toHaveProperty("Resultado");
    expect(rows(workbook, "Assuntos").slice(0, 2).map((row) => row.Assunto)).toEqual(["Contratos", "Cobrança"]);
    expect(rows(workbook, "Partes")[0]).toMatchObject({ Polo: "Ativo", Nome: "Parte A", "CPF/CNPJ": "00012345678" });
    expect(rows(workbook, "Partes")[1]).toMatchObject({ Polo: "Passivo", Nome: "Parte B" });
    expect(rows(workbook, "Representantes")[0]).toMatchObject({ "Parte representada": "Parte A", Representante: "Advogada A", OAB: "SC00001" });
    expect(rows(workbook, "Eventos").slice(0, 2).map((row) => row.Evento)).toEqual(["002", "001"]);
    expect(rows(workbook, "Documentos")[1]).toMatchObject({
      "ID da consulta": 27, "Ordem do evento": 1, Evento: "002", Documento: "Doc A", "Link do documento": "https://example.test/doc-a",
    });
  });

  it("mantém falhas e exporta campos de formatos antigos ou adicionais em células", () => {
    const workbook = exportAndRead([
      consultation({ result: { Classe: "Histórico", outro: { itens: [false, 0] } } }),
      consultation({ id: 13, status: "error", error_message: "Consulta indisponível" }),
      consultation({ id: 14, result: "Resposta como texto" }),
    ]);
    expect(workbook.SheetNames).toEqual(["Processos", "Detalhes adicionais"]);
    expect(rows(workbook, "Processos")[1]).toMatchObject({ "Status da consulta": "Erro", "Erro da consulta": "Consulta indisponível" });
    expect(rows(workbook, "Detalhes adicionais").map((row) => [row.Campo, row.Valor])).toEqual([
      ["Classe", "Histórico"], ["outro › itens › 1", false], ["outro › itens › 2", 0], ["Resultado", "Resposta como texto"],
    ]);
  });

  it("preserva textos maiores que o limite da célula e trata fórmulas como dados", () => {
    const longText = "a".repeat(32766) + "⚖️😀" + "b".repeat(20);
    const workbook = exportAndRead([consultation({ result: { eventos: [
      { evento: "01", descricao: longText, usuario: "=1+1" },
    ] } })]);
    const eventSheet = workbook.Sheets.Eventos;
    expect(eventSheet.G2).toMatchObject({ t: "s", v: "=1+1" });
    expect(eventSheet.G2.f).toBeUndefined();
    const pieces = rows(workbook, "Textos longos");
    expect(pieces).toHaveLength(2);
    expect(pieces[0]).toMatchObject({ Aba: "Eventos", Célula: "F2", Trecho: 1 });
    expect(pieces.map((row) => row.Texto).join("")).toBe(longText);
  });
});
