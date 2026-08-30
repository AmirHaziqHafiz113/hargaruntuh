"use client";

import { useActionState } from "react";

import { acknowledgeOperationalEvent } from "@/lib/admin/operations/actions";
import { IDLE_OPERATIONS_ACTION_STATE } from "@/lib/admin/operations/types";

interface AcknowledgeEventButtonProps {
  eventId: string;
}

/** Mirrors src/components/admin/social/SocialActionButton.tsx's shape — the one client boundary a plain, non-destructive action needs. No confirmation: acknowledging never deletes or rewrites event history (task section 8). */
export function AcknowledgeEventButton({ eventId }: AcknowledgeEventButtonProps) {
  const boundAction = acknowledgeOperationalEvent.bind(null, eventId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_OPERATIONS_ACTION_STATE);

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-2.5 text-xs font-semibold whitespace-nowrap text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
      >
        {isPending ? "..." : "Acknowledge"}
      </button>

      {state.status === "error" ? <p className="mt-1 max-w-36 text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}
