"use client";

import { useActionState } from "react";

import { collectProductsAction } from "@/lib/admin/retailers/collect-actions";
import { IDLE_COLLECT_PRODUCTS_STATE } from "@/lib/admin/retailers/collect-types";

interface CollectProductsButtonProps {
  sourceId: string;
  sourceName: string;
}

/**
 * Manually triggers src/operations/retailers/collect-runner.ts — the REAL
 * ingestion pass through the existing pipeline (products/listings/
 * price_history), never a second persistence system. Confirms before
 * running (same pattern as RunSourceButton/DiscoverSiteButton) since,
 * unlike Preview/Discover, this WRITES data.
 */
export function CollectProductsButton({ sourceId, sourceName }: CollectProductsButtonProps) {
  const boundAction = collectProductsAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_COLLECT_PRODUCTS_STATE);

  return (
    <div>
      <form
        action={formAction}
        onSubmit={(event) => {
          if (!window.confirm(`Collect products for "${sourceName}"? This fetches product pages and writes to the catalog.`)) {
            event.preventDefault();
          }
        }}
      >
        <button
          type="submit"
          disabled={isPending}
          className="inline-flex h-8 items-center justify-center rounded-lg border border-brand-300 px-3 text-xs font-semibold whitespace-nowrap text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isPending ? "Collecting..." : "Collect Products"}
        </button>
      </form>

      {state.status === "error" ? <p className="mt-1 max-w-52 text-[11px] text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        <div className="mt-1 max-w-52 space-y-0.5 text-[11px] text-ink-500">
          <p className="font-semibold text-save-700">{state.summary.ingested} ingested</p>
          <p>
            {state.summary.pagesChecked} checked · {state.summary.confirmedProducts} confirmed ·{" "}
            {state.summary.priceObservable} priced
          </p>
          <p>
            {state.summary.skippedNoPrice} no price · {state.summary.extractionFailures} not product ·{" "}
            {state.summary.errors} errors
          </p>
          {state.summary.qualityFlagged ? (
            <p className="font-semibold text-warn-700" title={state.summary.qualityReason ?? undefined}>
              Quality check flagged this run — review before trusting it.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
