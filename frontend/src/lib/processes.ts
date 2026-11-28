import type { ParsedSpreadsheet, ProcessEntry } from "../types";

const CANONICAL_PATTERN = /\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}/;
const FULL_CANONICAL_PATTERN = /^\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4}$/;

export function formatDigitsAsCnj(digits: string): string | null {
  if (!/^\d{20}$/.test(digits)) return null;
  return `${digits.slice(0, 7)}-${digits.slice(7, 9)}.${digits.slice(9, 13)}.${digits.slice(13, 14)}.${digits.slice(14, 16)}.${digits.slice(16, 20)}`;
}

export function extractProcessNumber(value: unknown): string | null {
  const text = String(value ?? "").trim();
  if (!text) return null;

  const canonical = text.match(CANONICAL_PATTERN)?.[0];
  if (canonical) return canonical;

  const digits = text.replace(/\D/g, "");
  return formatDigitsAsCnj(digits);
}

export function isValidCnjCheckDigit(processNumber: string): boolean {
  if (!FULL_CANONICAL_PATTERN.test(processNumber)) return false;
  const [sequentialAndDigit, year, justice, court, origin] = processNumber.split(".");
  const [sequential, checkDigit] = sequentialAndDigit.split("-");
  const calculation = `${sequential}${year}${justice}${court}${origin}${checkDigit}`;
  return BigInt(calculation) % 97n === 1n;
}

export function validateProcessNumber(value: unknown): {
  processNumber: string | null;
  valid: boolean;
  reason: string;
} {
  const raw = String(value ?? "").trim();
  if (!raw) {
    return { processNumber: null, valid: false, reason: "Linha vazia" };
  }

  const processNumber = extractProcessNumber(raw);
  if (!processNumber) {
    return {
      processNumber: null,
      valid: false,
      reason: "Formato CNJ não reconhecido",
    };
  }
  if (!processNumber.includes(".8.24.")) {
    return {
      processNumber,
      valid: false,
      reason: "Processo não pertence ao TJSC (8.24)",
    };
  }
  if (!isValidCnjCheckDigit(processNumber)) {
    return {
      processNumber,
      valid: false,
      reason: "Dígito verificador CNJ inválido",
    };
  }
  return { processNumber, valid: true, reason: "Pronto para consulta" };
}

export function analyzeColumn(
  rows: unknown[][],
  selectedColumn: number,
  dataStartIndex: number,
): ProcessEntry[] {
  const seen = new Set<string>();
  return rows.slice(dataStartIndex).map((row, offset) => {
    const raw = String(row[selectedColumn] ?? "").trim();
    const validation = validateProcessNumber(raw);
    const rowNumber = dataStartIndex + offset + 1;

    if (!validation.valid) {
      return {
        row: rowNumber,
        raw,
        processNumber: validation.processNumber,
        kind: "invalid",
        reason: validation.reason,
      };
    }

    const processNumber = validation.processNumber!;
    if (seen.has(processNumber)) {
      return {
        row: rowNumber,
        raw,
        processNumber,
        kind: "duplicate",
        reason: "Número repetido na planilha",
      };
    }
    seen.add(processNumber);
    return {
      row: rowNumber,
      raw,
      processNumber,
      kind: "valid",
      reason: validation.reason,
    };
  });
}

function detectColumn(rows: unknown[][], dataStartIndex: number): number | null {
  const maxColumns = Math.max(0, ...rows.map((row) => row.length));
  let bestColumn: number | null = null;
  let bestScore = 0;

  for (let column = 0; column < maxColumns; column += 1) {
    const score = rows
      .slice(dataStartIndex, dataStartIndex + 100)
      .reduce((total, row) => total + (extractProcessNumber(row[column]) ? 1 : 0), 0);
    if (score > bestScore) {
      bestScore = score;
      bestColumn = column;
    }
  }
  return bestScore > 0 ? bestColumn : null;
}

function columnLabel(index: number): string {
  let label = "";
  let value = index + 1;
  while (value > 0) {
    value -= 1;
    label = String.fromCharCode(65 + (value % 26)) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

export async function parseSpreadsheet(file: File): Promise<ParsedSpreadsheet> {
  const extension = file.name.split(".").pop()?.toLowerCase();
  if (!extension || !["xlsx", "xls", "csv"].includes(extension)) {
    throw new Error("Use um arquivo XLSX, XLS ou CSV.");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("O arquivo deve ter no máximo 10 MB.");
  }

  const [buffer, XLSX] = await Promise.all([file.arrayBuffer(), import("xlsx")]);
  const workbook = XLSX.read(buffer, { type: "array", cellDates: false });
  const firstSheet = workbook.SheetNames[0];
  if (!firstSheet) throw new Error("A planilha não possui abas legíveis.");

  const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[firstSheet], {
    header: 1,
    defval: "",
    raw: false,
    blankrows: false,
  });
  if (!rows.length) throw new Error("A planilha está vazia.");

  const firstRowHasProcess = rows[0].some((cell) => extractProcessNumber(cell));
  const dataStartIndex = firstRowHasProcess ? 0 : 1;
  const maxColumns = Math.max(...rows.map((row) => row.length));
  const headers = Array.from({ length: maxColumns }, (_, index) => {
    if (dataStartIndex === 0) return `Coluna ${columnLabel(index)}`;
    return String(rows[0][index] ?? "").trim() || `Coluna ${columnLabel(index)}`;
  });
  const selectedColumn = detectColumn(rows, dataStartIndex);
  const entries =
    selectedColumn === null ? [] : analyzeColumn(rows, selectedColumn, dataStartIndex);

  return {
    fileName: file.name,
    headers,
    rows,
    dataStartIndex,
    selectedColumn,
    autoDetected: selectedColumn !== null,
    entries,
  };
}

