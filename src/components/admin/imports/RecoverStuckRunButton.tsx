"use client";

import { useActionState } from "react";

import { recoverStuckImportAction } from "@/lib/admin/imports/actions";
import { IDLE_IMPORT_CONTROL_STATE } from "@/lib/admin/imports/types";

interface RecoverStuckRunButtonProps {
  runId: string;
}

/**
 * Only ever rendered for a super_admin viewing a run the server has already
 * flagged stale (AdminImportRunSummary re-checks the role and staleness
 * server-side too — this button being hidden client-side is not the
 * authorization boundary). This overrides worker ownership entirely, so the
 * confirmation is deliberately more explicit than the other action buttons
 * in this feature.
 */
export function RecoverStuckRunButton({ runId }: RecoverStuckRunButtonProps) {
  const boundAction = recoverStuckImportAction.bind(null, runId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_IMPORT_CONTROL_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (
            !window.confirm(
              "Pulihkan run terbengkalai ini? Hanya guna ini jika proses/worker asal TIDAK LAGI hidup. Tindakan ini akan menanda run sebagai dibatalkan secara terus, tanpa menunggu proses tersebut."
            )
          ) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-red-300 px-4 text-sm font-semibold whitespace-nowrap text-red-700 hover:bg-red-50 disabled:opacity-50"
        >
          {isPending ? "Memulihkan..." : "Recover Stuck Run"}
        </button>
      </form>

      {state.status !== "idle" ? (
        <p className={`mt-1 text-xs ${state.status === "ok" ? "text-save-700" : "text-red-600"}`}>{state.message}</p>
      ) : null}
    </div>
  );
}
