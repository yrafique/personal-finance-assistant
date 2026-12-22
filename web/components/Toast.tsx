"use client";

import { AnimatePresence, motion } from "motion/react";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { spring } from "@/lib/motion";
import { IconAlert, IconCheck } from "./Icons";

interface ToastInput {
  message: string;
  tone?: "neutral" | "error";
  action?: { label: string; onAction: () => void };
}
interface ToastItem extends ToastInput {
  id: number;
}

const ToastContext = createContext<(t: ToastInput) => void>(() => undefined);

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastItem | null>(null);
  const counter = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dismiss = useCallback(() => setToast(null), []);

  const show = useCallback((t: ToastInput) => {
    counter.current += 1;
    setToast({ ...t, id: counter.current });
  }, []);

  useEffect(() => {
    if (!toast) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setToast(null), toast.action ? 6000 : 3600);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [toast]);

  const value = useMemo(() => show, [show]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-region" aria-live="polite" aria-atomic="true">
        <AnimatePresence>
          {toast ? (
            <motion.div
              key={toast.id}
              className={`toast ${toast.tone === "error" ? "is-error" : ""}`}
              role={toast.tone === "error" ? "alert" : "status"}
              // Rises from the bottom edge and leaves along the same path. Transform and opacity only;
              // with reduced motion Motion drops the transform and keeps the fade.
              initial={{ opacity: 0, y: 28, scale: 0.96 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 28, scale: 0.96 }}
              transition={spring}
            >
              <span className="toast-icon" aria-hidden="true">
                {toast.tone === "error" ? <IconAlert size={18} /> : <IconCheck size={14} />}
              </span>
              <span className="toast-message">{toast.message}</span>
              {toast.action ? (
                <button
                  type="button"
                  className="toast-action"
                  onClick={() => {
                    toast.action?.onAction();
                    dismiss();
                  }}
                >
                  {toast.action.label}
                </button>
              ) : null}
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}
