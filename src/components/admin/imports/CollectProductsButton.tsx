"use client";

import Link from "next/link";
import { useActionState } from "react";

import { collectProductsAction } from "@/lib/admin/retailers/collect-actions";
import { IDLE_COLLECT_PRODUCTS_STATE } from "@/lib/admin/retailers/collect-types";

interface CollectProductsButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * Queues a manual collection request for a Website source — see
 * src/operations/retailers/collect-runner.ts. The click itself only writes
 * ONE `queued` `import_runs` row and returns immediately; it never waits
 * for a single retailer page fetch (a real collection can take several
 * minutes, which used to make this button — and the whole admin request —
 * hang, risking a Cloudflare Worker timeout). The actual collection runs
 * in the background on the next scheduler tick (up to ~5 minutes later,
 * accepted for MVP) — see run-queued-manual-collections.ts.
 *
 * Confirms before queueing (same pattern as RunSourceButton/DiscoverSiteButton)
 * since this eventually WRITES catalog data, even though the click itself
 * does not.
 */
export function CollectProductsButton({ sourceId, sourceName }: CollectProductsButtonProps) {
  const boundAction = collectProductsAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_COLLECT_PRODUCTS_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Queue a deal collection for "${sourceName}"? This will check deal-likely product pages in the background and record any qualifying price drops.`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Queueing..." : "Collect Deals"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-52 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "queued" || state.status === "already_queued" ? (
        <div className="mt-1 max-w-52 space-y-0.5 text-[11px] text-ink-500">
          <p className="font-semibold text-save-700">
            {state.status === "queued" ? "Collection queued. You can leave this page." : "Collection already queued/running."}
          </p>
          <Link href={`/admin/imports/${state.importRunId}`} className="font-semibold text-brand-600 underline">
            View Import
          </Link>
        </div>
      ) : null}
    </div>
  );
}
