import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import type { ToastMessage } from "../types";

interface ToastsProps {
  items: ToastMessage[];
  onDismiss: (id: number) => void;
}

const icons = {
  success: CheckCircle2,
  error: CircleAlert,
  info: Info,
};

export function Toasts({ items, onDismiss }: ToastsProps) {
  return (
    <div className="toast-region" aria-live="polite" aria-atomic="false">
      {items.map((toast) => {
        const Icon = icons[toast.type];
        return (
          <div className={`toast toast-${toast.type}`} key={toast.id}>
            <Icon size={20} />
            <div>
              <strong>{toast.title}</strong>
              {toast.message && <p>{toast.message}</p>}
            </div>
            <button aria-label="Fechar notificação" onClick={() => onDismiss(toast.id)}>
              <X size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

