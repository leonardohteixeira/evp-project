import type { ItemStatus, RunStatus, ValidationKind } from "../types";
import { itemStatusLabel, runStatusLabel } from "../lib/format";

type Status = ItemStatus | RunStatus | ValidationKind;

const validationLabels: Record<ValidationKind, string> = {
  valid: "Válido",
  invalid: "Inválido",
  duplicate: "Duplicado",
};

export function StatusBadge({ status }: { status: Status }) {
  const label =
    status in itemStatusLabel
      ? itemStatusLabel[status as ItemStatus]
      : status in runStatusLabel
        ? runStatusLabel[status as RunStatus]
        : validationLabels[status as ValidationKind];
  return <span className={`status-badge status-${status}`}>{label}</span>;
}

