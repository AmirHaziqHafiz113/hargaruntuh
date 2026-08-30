"use client";

import { useActionState } from "react";

import { scheduleSocialPost } from "@/lib/admin/social/actions";
import { IDLE_SOCIAL_ACTION_STATE } from "@/lib/admin/social/types";
import { formatUtcForScheduleInput } from "@/social/scheduling";

interface SocialScheduleFormProps {
  id: string;
  /** Pre-fills the input from an existing schedule when rescheduling (status "scheduled"); undefined for a fresh schedule from "approved". */
  currentScheduledAt: string | null;
}

/**
 * The one form needing an extra input beyond a plain confirm button:
 * `<input type="datetime-local">`, submitted and interpreted as
 * Asia/Kuala_Lumpur wall-clock time (src/social/scheduling.ts does the
 * actual UTC conversion server-side — this component never computes the
 * UTC instant itself, only pre-fills the MYT display value).
 */
export function SocialScheduleForm({ id, currentScheduledAt }: SocialScheduleFormProps) {
  const boundAction = scheduleSocialPost.bind(null, id);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SOCIAL_ACTION_STATE);

  return (
    <form action={formAction} className="flex flex-col gap-1">
      <input
        type="datetime-local"
        name="scheduledAt"
        defaultValue={currentScheduledAt ? formatUtcForScheduleInput(currentScheduledAt) : undefined}
        aria-label="Schedule time (MYT)"
        className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-ink-900"
      />
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-2.5 text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600 disabled:opacity-50"
      >
        {isPending ? "..." : currentScheduledAt ? "Reschedule" : "Schedule"}
      </button>
      {state.status === "error" ? <p className="max-w-36 text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}
