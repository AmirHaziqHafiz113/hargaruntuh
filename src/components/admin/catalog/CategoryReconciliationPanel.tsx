"use client";

import { useActionState, useState } from "react";

import {
  applyCategoryReconciliationAction,
  runCategoryReconciliationDryRunAction,
} from "@/lib/admin/catalog/category-reconciliation-actions";
import {
  IDLE_CATEGORY_RECONCILIATION_APPLY_STATE,
  IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE,
} from "@/lib/admin/catalog/category-reconciliation-types";

/**
 * Production-safe replacement for manually curling the dev-only
 * /api/dev/backfill-product-categories route. One primary button
 * ("Reconcile All Categories") runs a dry run and shows a confirmation
 * summary; nothing is written until the admin explicitly clicks
 * "Reconcile N Products" — Cancel discards the preview without applying
 * anything. Already-categorized products are always skipped automatically
 * (the underlying scan only ever looks at category_id IS NULL rows).
 */
export function CategoryReconciliationPanel() {
  const [dryRunState, runDryRun, isDryRunPending] = useActionState(
    runCategoryReconciliationDryRunAction,
    IDLE_CATEGORY_RECONCILIATION_DRY_RUN_STATE
  );
  const [applyState, runApply, isApplyPending] = useActionState(
    applyCategoryReconciliationAction,
    IDLE_CATEGORY_RECONCILIATION_APPLY_STATE
  );
  const [confirming, setConfirming] = useState(false);

  const canApply = dryRunState.status === "ok" && (dryRunState.matched ?? 0) > 0;
  const showConfirmation = confirming && dryRunState.status === "ok" && applyState.status === "idle";

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Product Category Reconciliation</h2>
        <p className="text-xs text-ink-500">
          Finds existing products with no category assigned and maps them to a canonical Cheapskit category using the
          same keyword mapper new Shopee products already use. Already-categorized products are always skipped —
          nothing is written until you confirm.
        </p>
      </div>

      {!showConfirmation ? (
        <form
          action={runDryRun}
          onSubmit={() => setConfirming(true)}
        >
          <button
            type="submit"
            disabled={isDryRunPending}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {isDryRunPending ? "Scanning..." : "Reconcile All Categories"}
          </button>
        </form>
      ) : null}

      {dryRunState.status === "error" ? <p className="text-sm text-danger-600">{dryRunState.message}</p> : null}

      {showConfirmation && dryRunState.status === "ok" ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Already categorized</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{dryRunState.alreadyCategorized}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Uncategorized</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{dryRunState.scanned}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Can reconcile</dt>
              <dd className="text-lg font-semibold tabular-nums text-save-700">{dryRunState.matched}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Unmatched</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{dryRunState.unmatched}</dd>
            </div>
          </dl>

          {dryRunState.examples && dryRunState.examples.length > 0 ? (
            <div className="rounded-lg border border-line/60 p-3">
              <p className="text-xs font-semibold text-ink-900">Example mappings</p>
              <ul className="mt-1 space-y-0.5 text-xs text-ink-700">
                {dryRunState.examples.map((example) => (
                  <li key={example.productName}>
                    {example.productName} → {example.categoryName}
                    <span className="text-ink-400"> (Source: {example.source})</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:bg-canvas"
            >
              Cancel
            </button>
            <form action={runApply}>
              <button
                type="submit"
                disabled={isApplyPending || !canApply}
                className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
              >
                {isApplyPending ? "Applying..." : `Reconcile ${dryRunState.matched ?? 0} Products`}
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {applyState.status === "error" ? <p className="text-sm text-danger-600">{applyState.message}</p> : null}

      {applyState.status === "ok" ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Updated</dt>
              <dd className="text-lg font-semibold tabular-nums text-save-700">{applyState.updated}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Skipped</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{applyState.skipped}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Still uncategorized</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{applyState.stillUncategorized}</dd>
            </div>
          </dl>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            className="inline-flex h-8 items-center justify-center rounded-lg border border-line px-3 text-xs font-semibold text-ink-700 hover:bg-canvas"
          >
            Done
          </button>
        </div>
      ) : null}
    </section>
  );
}
