"use client";

import { useActionState } from "react";

import { revealAlertEmail } from "@/lib/admin/alerts/actions";
import { IDLE_REVEAL_EMAIL_STATE } from "@/lib/admin/alerts/types";

interface RevealEmailButtonProps {
  id: string;
  maskedEmail: string;
}

/**
 * The explicit detail-view click this task requires before a full email
 * address is ever shown — see src/lib/admin/alerts/actions.ts's
 * revealAlertEmail. Renders the masked address until clicked; the real
 * address, once revealed, is never re-masked without a page reload (a
 * deliberate MVP simplification — no "hide again" toggle).
 */
export function RevealEmailButton({ id, maskedEmail }: RevealEmailButtonProps) {
  const boundAction = revealAlertEmail.bind(null, id);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_REVEAL_EMAIL_STATE);

  if (state.status === "ok") {
    return <span className="font-mono text-xs text-ink-900">{state.email}</span>;
  }

  return (
    <form action={formAction} className="flex items-center gap-1.5">
      <span className="font-mono text-xs text-ink-700">{maskedEmail}</span>
      <button
        type="submit"
        disabled={isPending}
        className="text-[11px] font-semibold text-brand-600 hover:text-brand-700 disabled:opacity-50"
      >
        {isPending ? "..." : "Reveal"}
      </button>
      {state.status === "error" ? <span className="text-[11px] text-danger-600">{state.message}</span> : null}
    </form>
  );
}
