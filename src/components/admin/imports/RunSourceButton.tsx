"use client";

import Link from "next/link";
import { useActionState } from "react";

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

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Jalankan import untuk "${sourceName}" sekarang?`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Menjalankan..." : "Run Now"}
        </button>
      </form>

      {state.status === "error" ? (
        <p className="mt-1 max-w-48 text-[11px] text-red-600">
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
        <div className="mt-1 max-w-48 text-[11px] space-y-0.5">
          <p className="text-save-700">{state.message}</p>
          {state.dealEvaluationWarning ? (
            <p className="text-amber-700">{state.dealEvaluationWarning}</p>
          ) : null}
          {state.importRunId ? (
            <Link
              href={`/admin/imports/${state.importRunId}`}
              className="block font-semibold text-brand-600 underline"
            >
              Lihat butiran larian →
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
