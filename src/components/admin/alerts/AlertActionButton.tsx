"use client";

import { useActionState } from "react";

import type { AlertActionState } from "@/lib/admin/alerts/types";
import { cn } from "@/lib/utils";

type AlertActionFn = (id: string, prevState: AlertActionState, formData: FormData) => Promise<AlertActionState>;

interface AlertActionButtonProps {
  id: string;
  action: AlertActionFn;
  label: string;
  confirmMessage?: string;
  tone?: "default" | "danger";
}

const INITIAL_STATE: AlertActionState = { status: "idle" };

/** Mirrors src/components/admin/social/SocialActionButton.tsx exactly — the one client boundary a plain status-transition action needs. */
export function AlertActionButton({ id, action, label, confirmMessage, tone = "default" }: AlertActionButtonProps) {
  const boundAction = action.bind(null, id);
  const [state, formAction, isPending] = useActionState(boundAction, INITIAL_STATE);

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (confirmMessage && !window.confirm(confirmMessage)) {
          event.preventDefault();
        }
      }}
    >
      <button
        type="submit"
        disabled={isPending}
        className={cn(
          "inline-flex h-8 w-full items-center justify-center rounded-lg border px-2.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50",
          tone === "danger"
            ? "border-red-200 text-red-600 hover:bg-red-50"
            : "border-line text-ink-700 hover:border-brand-300 hover:text-brand-600"
        )}
      >
        {isPending ? "..." : label}
      </button>

      {state.status === "error" ? <p className="mt-1 max-w-36 text-[11px] text-red-600">{state.message}</p> : null}
    </form>
  );
}
