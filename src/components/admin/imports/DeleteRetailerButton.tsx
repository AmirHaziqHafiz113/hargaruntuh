"use client";

import { useActionState } from "react";

import { deactivateRetailerAction } from "@/lib/admin/retailers/manage-actions";
import { IDLE_SET_RETAILER_ACTIVE_STATE } from "@/lib/admin/retailers/manage-types";

interface DeleteRetailerButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * User-facing "Delete Retailer" (Step 0 Part 7) — internally just
 * deactivateRetailerAction (setRetailerActive(false)), the SAME safe
 * archive semantics Manage's own Deactivate control uses. Never a hard
 * delete: FK audit (see the Admin CRUD task report) proved that's unsafe
 * (import_runs RESTRICTs it, discovered_pages would CASCADE it) — products,
 * listings, discovered_pages, price_history, deals, and social/audit
 * history are all preserved untouched, only `data_sources.is_active` flips.
 */
export function DeleteRetailerButton({ sourceId, sourceName }: DeleteRetailerButtonProps) {
  const boundAction = deactivateRetailerAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_SET_RETAILER_ACTIVE_STATE);

  if (state.status === "ok") {
    return <span className="text-[11px] text-ink-400">Removed from active Sources.</span>;
  }

  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (
          !window.confirm(
            `Delete ${sourceName}?\n\nThis will stop all monitoring and remove the retailer from the active Sources list. Historical deal and price data will be retained.`
          )
        ) {
          event.preventDefault();
        }
      }}
    >
      <button
        type="submit"
        disabled={isPending}
        className="inline-flex h-8 items-center justify-center rounded-lg border border-danger-300 px-3 text-xs font-semibold text-danger-600 hover:bg-danger-50 disabled:opacity-50"
      >
        {isPending ? "Working..." : "Delete"}
      </button>
      {state.status === "error" ? <p className="mt-1 max-w-40 text-[11px] text-danger-600">{state.message}</p> : null}
    </form>
  );
}
