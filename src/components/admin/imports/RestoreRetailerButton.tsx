"use client";

import { useActionState } from "react";

import { reactivateRetailerAction } from "@/lib/admin/retailers/manage-actions";
import { IDLE_SET_RETAILER_ACTIVE_STATE } from "@/lib/admin/retailers/manage-types";

interface RestoreRetailerButtonProps {
  sourceId: string;
}

/**
 * "Restore" for an Archived retailer (Step 0 Part 8). Reactivates AND
 * automatically triggers a rescan (reactivateRetailerAction's own doc) —
 * never trusts stale watcher state from before the retailer was archived.
 */
export function RestoreRetailerButton({ sourceId }: RestoreRetailerButtonProps) {
  const boundAction = reactivateRetailerAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SET_RETAILER_ACTIVE_STATE);

  if (state.status === "ok") {
    return <p className="text-[11px] font-semibold text-save-700">{state.message}</p>;
  }

  return (
    <form action={formAction}>
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
      >
        {isPending ? "Restoring..." : "Restore"}
      </button>
      {state.status === "error" ? <p className="mt-1 max-w-40 text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}
