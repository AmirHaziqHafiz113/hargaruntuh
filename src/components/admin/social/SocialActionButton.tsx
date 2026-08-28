"use client";

import { useActionState } from "react";

import type { SocialActionState } from "@/lib/admin/social/types";
import { cn } from "@/lib/utils";

type SocialActionFn = (id: string, prevState: SocialActionState, formData: FormData) => Promise<SocialActionState>;

interface SocialActionButtonProps {
  id: string;
  action: SocialActionFn;
  label: string;
  /** Shown via a plain browser `confirm()` before submitting — same "basic browser confirmation" allowance as src/components/admin/deals/DealActionButton.tsx. Omit for non-destructive actions. */
  confirmMessage?: string;
  tone?: "default" | "danger";
}

const INITIAL_STATE: SocialActionState = { status: "idle" };

/**
 * The one client boundary a plain status-transition action needs — mirrors
 * src/components/admin/deals/DealActionButton.tsx exactly. Actions that need
 * extra input (schedule, edit caption, generate) get their own small client
 * components instead (SocialScheduleForm, SocialCaptionEditor,
 * GenerateSocialPostButton).
 */
export function SocialActionButton({ id, action, label, confirmMessage, tone = "default" }: SocialActionButtonProps) {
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
