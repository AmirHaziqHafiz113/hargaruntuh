"use client";

import { useActionState } from "react";

import { generateSocialQueueAction } from "@/lib/admin/social/actions";
import { IDLE_GENERATE_SOCIAL_QUEUE_STATE } from "@/lib/admin/social/types";
import { SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS } from "@/social/queue-generation-config";

/**
 * "Generate Social Posts" (Social Publishing Queue, task section 10) — an
 * admin picks a small requested count (1/5/10), and the server finds up to
 * that many currently-active deals with DISTINCT canonical products (task
 * section 1). Publishing itself always still requires separate manual
 * review/approval in the existing queue below — this only ever creates
 * `pending_review` candidates, exactly like every other social-post
 * creation path in this codebase.
 *
 * A one-row inline form, matching GenerateSocialPostButton's own
 * "never a separate page" precedent.
 */
export function GenerateSocialQueueButton() {
  const [state, formAction, isPending] = useActionState(generateSocialQueueAction, IDLE_GENERATE_SOCIAL_QUEUE_STATE);

  return (
    <form action={formAction} className="flex flex-col items-end gap-1">
      <div className="flex items-center gap-1.5">
        <select
          name="count"
          defaultValue={5}
          aria-label="Number of social posts to generate"
          className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
        >
          {SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS.map((count) => (
            <option key={count} value={count}>
              {count}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-600 px-3 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
        >
          {isPending ? "Generating…" : "Generate Social Posts"}
        </button>
      </div>

      {state.status === "ok" ? (
        <p className="text-xs font-semibold text-save-600">
          {state.createdCount} campaign{state.createdCount === 1 ? "" : "s"} created
          {state.skippedForDuplicateProduct > 0
            ? ` — ${state.skippedForDuplicateProduct} skipped because no additional unique products were eligible`
            : ""}
          {state.skippedForIneligibleSaleEvent > 0
            ? ` — ${state.skippedForIneligibleSaleEvent} skipped: no new sale event yet (cooldown or price not materially lower)`
            : ""}
          {state.skippedForMissingImage > 0
            ? ` — ${state.skippedForMissingImage} skipped: image missing (not ready — product image required)`
            : ""}
          .
        </p>
      ) : null}
      {state.status === "error" ? <p className="text-xs text-danger-600">{state.message}</p> : null}
    </form>
  );
}
