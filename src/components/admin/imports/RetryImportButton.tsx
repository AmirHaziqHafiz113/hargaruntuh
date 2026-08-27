"use client";

import Link from "next/link";
import { useActionState } from "react";

import { retryImportRunAction } from "@/lib/admin/imports/actions";
import { IDLE_IMPORT_OPERATION_STATE } from "@/lib/admin/imports/types";

interface RetryImportButtonProps {
  runId: string;
}

/**
 * Shown only by the caller when the run's CURRENT status (as last rendered)
 * is `failed`/`cancelled` — see AdminImportRunSummary. The action itself
 * still re-validates this from a fresh read before doing anything, so a run
 * that changed state after the page loaded is never blindly retried.
 */
export function RetryImportButton({ runId }: RetryImportButtonProps) {
  const boundAction = retryImportRunAction.bind(null, runId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_IMPORT_OPERATION_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm("Cuba semula import ini?")) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-brand-300 px-4 text-sm font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Menjalankan..." : "Cuba Semula"}
        </button>
      </form>

      {state.status === "error" ? (
        <p className="mt-1 text-xs text-red-600">
          {state.message}
          {state.inFlightRunId ? (
            <>
              {" "}
              <Link href={`/admin/imports/${state.inFlightRunId}`} className="underline">
                Lihat larian
              </Link>
            </>
          ) : null}
        </p>
      ) : null}

      {state.status === "ok" ? (
        <div className="mt-1 text-xs space-y-0.5">
          <p className="text-save-700">{state.message}</p>
          {state.dealEvaluationWarning ? (
            <p className="text-amber-700">{state.dealEvaluationWarning}</p>
          ) : null}
          {state.importRunId ? (
            <Link
              href={`/admin/imports/${state.importRunId}`}
              className="block font-semibold text-brand-600 underline"
            >
              Lihat larian baharu →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
