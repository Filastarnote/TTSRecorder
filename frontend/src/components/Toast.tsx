import { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { IconAlert, IconCheck, IconInfo, IconX } from './icons';

type ToastKind = 'success' | 'error' | 'info';

interface ToastInput {
  kind?: ToastKind;
  title?: string;
  message: string;
}

interface ToastItem {
  id: number;
  kind: ToastKind;
  title?: string;
  message: string;
}

export interface ToastApi {
  push: (toast: ToastInput) => void;
  success: (message: string, title?: string) => void;
  error: (message: string, title?: string) => void;
  info: (message: string, title?: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const context = useContext(ToastContext);
  if (!context) throw new Error('useToast must be used inside ToastProvider');
  return context;
}

const ICONS = {
  success: IconCheck,
  error: IconAlert,
  info: IconInfo,
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const push = useCallback(
    (input: ToastInput) => {
      const id = ++nextId.current;
      const kind = input.kind ?? 'info';
      setItems((prev) => [...prev.slice(-3), { id, kind, title: input.title, message: input.message }]);
      window.setTimeout(() => dismiss(id), kind === 'error' ? 7000 : 4500);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      push,
      success: (message, title) => push({ kind: 'success', message, title }),
      error: (message, title) => push({ kind: 'error', message, title }),
      info: (message, title) => push({ kind: 'info', message, title }),
    }),
    [push],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {items.map((item) => {
          const Icon = ICONS[item.kind];
          return (
            <div
              key={item.id}
              className={`toast toast-${item.kind}`}
              role={item.kind === 'error' ? 'alert' : 'status'}
            >
              <span className="toast-icon">
                <Icon width={16} height={16} />
              </span>
              <div className="toast-content">
                {item.title ? <div className="toast-title">{item.title}</div> : null}
                <div className="toast-message">{item.message}</div>
              </div>
              <button
                type="button"
                className="toast-close"
                onClick={() => dismiss(item.id)}
                aria-label="Закрыть уведомление"
              >
                <IconX width={14} height={14} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}
