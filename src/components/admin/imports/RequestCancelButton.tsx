"use client";

import { useActionState } from "react";

import { requestImportCancellationAction } from "@/lib/admin/imports/actions";
import { IDLE_IMPORT_CONTROL_STATE } from "@/lib/admin/imports/types";

interface RequestCancelButtonProps {
  runId: string;
}

/**
 * Requests cooperative cancellation only — never an immediate stop. The
 * parent (AdminImportRunSummary) only renders this when the run is still
 * in-flight AND no cancellation has been requested yet; once requested, a
 * page refresh (triggered by the action's own revalidatePath) swaps this
 * for a static "Cancellation requested" label instead of re-rendering
 * this same button.
 */
export function RequestCancelButton({ runId }: RequestCancelButtonProps) {
  const boundAction = requestImportCancellationAction.bind(null, runId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_IMPORT_CONTROL_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (
            !window.confirm(
              "Request cancellation of this run? It will stop at the next safe point (between records), not immediately."
            )
          ) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-warn-600/30 px-4 text-sm font-semibold whitespace-nowrap text-warn-700 hover:bg-warn-50 disabled:opacity-50"
        >
          {isPending ? "Sending..." : "Request Cancel"}
        </button>
      </form>

      {state.status !== "idle" ? (
        <p className={`mt-1 text-xs ${state.status === "ok" ? "text-save-700" : "text-danger-600"}`}>{state.message}</p>
      ) : null}
    </div>
  );
}
