"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useActionState, useEffect } from "react";

import { runSourceNowAction } from "@/lib/admin/imports/actions";
import { IDLE_IMPORT_OPERATION_STATE } from "@/lib/admin/imports/types";

interface RunSourceButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * The one client boundary this needs: a small per-source island that calls
 * runSourceNowAction via useActionState, confirms before starting (a plain
 * browser confirm(), not custom modal infrastructure), disables itself
 * while pending, and renders the action's own returned result inline —
 * including a link to the new run and any deal-evaluation warning. The
 * Sources page itself stays a Server Component.
 *
 * Disabling the button is a UX courtesy only, not the concurrency
 * guarantee — a double submission (or a second browser tab) is still safely
 * handled by the DB-level guard the action itself relies on
 * (src/operations/imports/overlap.ts).
 */
export function RunSourceButton({ sourceId, sourceName }: RunSourceButtonProps) {
  const boundAction = runSourceNowAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_IMPORT_OPERATION_STATE);
  const router = useRouter();

  // A run on the Workers Free envelope skips the in-action page re-render (it would spend
  // external subrequests the run needs); refresh in a SEPARATE request once the result arrives.
  useEffect(() => {
    if (state.status === "ok") {
      router.refresh();
    }
  }, [state, router]);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Run the import for "${sourceName}" now?`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Running..." : "Run Now"}
        </button>
      </form>

      {state.status === "error" ? (
        <p className="mt-1 max-w-48 text-[11px] text-danger-600">
          {state.message}
          {state.inFlightRunId ? (
            <>
              {" "}
              <Link href={`/admin/imports/${state.inFlightRunId}`} className="underline">
                View run
              </Link>
            </>
          ) : null}
        </p>
      ) : null}

      {state.status === "ok" ? (
        <div className="mt-1 max-w-48 text-[11px] space-y-0.5">
          <p className="text-save-700">{state.message}</p>
          {state.dealEvaluationWarning ? (
            <p className="text-warn-700">{state.dealEvaluationWarning}</p>
          ) : null}
          {state.importRunId ? (
            <Link
              href={`/admin/imports/${state.importRunId}`}
              className="block font-semibold text-brand-600 underline"
            >
              View run details →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
