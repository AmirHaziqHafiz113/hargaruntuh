"use client";

import { useActionState } from "react";

import { cn } from "@/lib/utils";
import type { DealActionState } from "@/lib/admin/deals/types";

type DealActionFn = (
  dealId: string,
  prevState: DealActionState,
  formData: FormData
) => Promise<DealActionState>;

interface DealActionButtonProps {
  dealId: string;
  action: DealActionFn;
  label: string;
  /** Shown via a plain browser `confirm()` before submitting — the task's own "basic browser confirmation" allowance, not custom modal infrastructure. Omit for non-destructive actions (Activate, Return to Automation). */
  confirmMessage?: string;
  tone?: "default" | "danger";
}

const INITIAL_STATE: DealActionState = { status: "idle" };

/**
 * The one client boundary this feature needs: a single action button that
 * calls its bound Server Action via `useActionState`, shows a plain
 * `confirm()` for destructive actions, and renders the action's own
 * returned error message inline. The admin deals PAGE itself stays a Server
 * Component — only this small per-button island is client-rendered.
 */
export function DealActionButton({
  dealId,
  action,
  label,
  confirmMessage,
  tone = "default",
}: DealActionButtonProps) {
  const boundAction = action.bind(null, dealId);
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

      {state.status === "error" ? (
        <p className="mt-1 max-w-36 text-[11px] text-red-600">{state.message}</p>
      ) : null}
    </form>
  );
}
