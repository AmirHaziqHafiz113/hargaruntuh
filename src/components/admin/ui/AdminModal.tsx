"use client";

import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { CloseIcon } from "./icons";

interface AdminModalProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  widthClassName?: string;
}

/**
 * Generic admin dialog — same fixed-overlay/scrim/panel shape as
 * src/components/products/PriceAlertTrigger.tsx's inline modal (the one
 * existing modal precedent in this codebase), generalized into a reusable
 * component: ESC closes it, clicking the backdrop closes it, and focus
 * moves onto the panel on open so keyboard users land inside the dialog
 * rather than on whatever was focused behind it (task's own "modal focus
 * behavior" / "ESC closes modal where appropriate" requirements).
 */
export function AdminModal({ title, onClose, children, widthClassName = "max-w-lg" }: AdminModalProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    panelRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className={cn(
          "max-h-[90vh] w-full overflow-y-auto rounded-xl border border-line bg-surface p-5 shadow-lg outline-none",
          widthClassName
        )}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-ink-900">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-ink-400 hover:bg-canvas hover:text-ink-700"
          >
            <CloseIcon className="h-5 w-5" />
          </button>
        </div>

        {children}
      </div>
    </div>
  );
}
