"use client";

import { useActionState } from "react";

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
 * /api/dev/backfill-product-categories route. Nothing is written when this
 * panel mounts or when Dry Run is clicked — Apply is its own separate
 * server action that the admin must click explicitly, and it stays
 * disabled until a dry run has actually reported something to apply.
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

  const canApply = dryRunState.status === "ok" && (dryRunState.matched ?? 0) > 0;

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Product Category Reconciliation</h2>
        <p className="text-xs text-ink-500">
          Finds existing products with no category assigned and maps them to a canonical Cheapskit category using the
          same keyword mapper new Shopee products already use. Run a dry run first — nothing is written until you
          click Apply Categories.
        </p>
      </div>

      <form action={runDryRun}>
        <button
          type="submit"
          disabled={isDryRunPending}
          className="inline-flex h-9 items-center justify-center rounded-lg border border-brand-300 px-4 text-sm font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50"
        >
          {isDryRunPending ? "Scanning..." : "Dry Run"}
        </button>
      </form>

      {dryRunState.status === "error" ? <p className="text-sm text-danger-600">{dryRunState.message}</p> : null}

      {dryRunState.status === "ok" ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Uncategorized products</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{dryRunState.scanned}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Can be mapped automatically</dt>
              <dd className="text-lg font-semibold tabular-nums text-save-700">{dryRunState.matched}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Ambiguous/unmatched</dt>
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
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <form action={runApply}>
            <button
              type="submit"
              disabled={isApplyPending || !canApply}
              className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
            >
              {isApplyPending ? "Applying..." : "Apply Categories"}
            </button>
          </form>
        </div>
      ) : null}

      {applyState.status === "error" ? <p className="text-sm text-danger-600">{applyState.message}</p> : null}

      {applyState.status === "ok" ? (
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
      ) : null}
    </section>
  );
}
