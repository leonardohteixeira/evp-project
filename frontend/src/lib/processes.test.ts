import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import {
  analyzeColumn,
  extractProcessNumber,
  isValidCnjCheckDigit,
  parseSpreadsheet,
  validateProcessNumber,
} from "./processes";

describe("validação CNJ", () => {
  const valid = "0306812-59.2016.8.24.0008";

  it("preserva a forma canônica e o zero inicial", () => {
    expect(extractProcessNumber(valid)).toBe(valid);
    expect(extractProcessNumber("03068125920168240008")).toBe(valid);
  });

  it("valida o dígito verificador do exemplo", () => {
    expect(isValidCnjCheckDigit(valid)).toBe(true);
    expect(isValidCnjCheckDigit("0306812-58.2016.8.24.0008")).toBe(false);
  });

  it("rejeita processo de outro tribunal", () => {
    const result = validateProcessNumber("0306812-59.2016.8.26.0008");
    expect(result.valid).toBe(false);
    expect(result.reason).toContain("TJSC");
  });

  it("mantém inválidos e duplicados explícitos", () => {
    const entries = analyzeColumn(
      [["Processo"], [valid], [valid], [""]],
      0,
      1,
    );
    expect(entries.map((entry) => entry.kind)).toEqual(["valid", "duplicate", "invalid"]);
    expect(entries[2].reason).toBe("Linha vazia");
  });

  it("lê um arquivo XLSX real e identifica automaticamente a coluna", async () => {
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.aoa_to_sheet([
      ["Cliente", "Número do processo"],
      ["Ana", valid],
      ["Beto", valid],
      ["Carla", "valor inválido"],
    ]);
    XLSX.utils.book_append_sheet(workbook, worksheet, "Processos");
    const contents = XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
    const file = {
      name: "processos.xlsx",
      size: contents.byteLength,
      arrayBuffer: async () => contents,
    } as File;

    const parsed = await parseSpreadsheet(file);
    expect(parsed.selectedColumn).toBe(1);
    expect(parsed.entries.map((entry) => entry.kind)).toEqual([
      "valid",
      "duplicate",
      "invalid",
    ]);
  });
});
