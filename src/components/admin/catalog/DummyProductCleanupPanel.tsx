"use client";

import { useActionState, useState } from "react";

import {
  applyDummyProductCleanupAction,
  runDummyProductCleanupDryRunAction,
} from "@/lib/admin/catalog/dummy-product-cleanup-actions";
import {
  IDLE_DUMMY_PRODUCT_CLEANUP_APPLY_STATE,
  IDLE_DUMMY_PRODUCT_CLEANUP_DRY_RUN_STATE,
} from "@/lib/admin/catalog/dummy-product-cleanup-types";

/**
 * "Clean Up Test Products" — one primary button runs a dry run and shows a
 * confirmation summary (product names, source, reason); nothing is archived
 * until the admin explicitly clicks "Archive N Test Products" — Cancel
 * discards the preview without applying anything. Archives via the existing
 * products.status = 'archived' Archive semantics only — never a hard
 * delete, never touches listings/deals/price_history.
 */
export function DummyProductCleanupPanel() {
  const [dryRunState, runDryRun, isDryRunPending] = useActionState(
    runDummyProductCleanupDryRunAction,
    IDLE_DUMMY_PRODUCT_CLEANUP_DRY_RUN_STATE
  );
  const [applyState, runApply, isApplyPending] = useActionState(
    applyDummyProductCleanupAction,
    IDLE_DUMMY_PRODUCT_CLEANUP_APPLY_STATE
  );
  const [confirming, setConfirming] = useState(false);

  const canApply = dryRunState.status === "ok" && (dryRunState.found ?? 0) > 0;
  const showConfirmation = confirming && dryRunState.status === "ok" && applyState.status === "idle";

  return (
    <section className="space-y-4 rounded-xl border border-line bg-surface p-4">
      <div>
        <h2 className="text-sm font-semibold text-ink-900">Clean Up Test Products</h2>
        <p className="text-xs text-ink-500">
          Finds products positively identifiable as local fixture data or a dev test-ingestion leftover — never a
          guess from a product&apos;s name or price. Nothing is archived until you confirm.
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
            {isDryRunPending ? "Scanning..." : "Scan For Test Products"}
          </button>
        </form>
      ) : null}

      {dryRunState.status === "error" ? <p className="text-sm text-danger-600">{dryRunState.message}</p> : null}

      {showConfirmation && dryRunState.status === "ok" ? (
        <div className="space-y-3">
          <p className="text-sm text-ink-900">
            Dummy/test products found: <span className="font-semibold tabular-nums">{dryRunState.found}</span>
            <span className="text-ink-500"> (of {dryRunState.scanned} scanned)</span>
          </p>

          {dryRunState.examples && dryRunState.examples.length > 0 ? (
            <div className="rounded-lg border border-line/60 p-3">
              <p className="text-xs font-semibold text-ink-900">Products to archive</p>
              <ul className="mt-1 space-y-1 text-xs text-ink-700">
                {dryRunState.examples.map((example) => (
                  <li key={`${example.productSlug ?? example.productName}`}>
                    {example.productName}
                    <span className="text-ink-400"> — {example.reasons.join(", ")}</span>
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
                className="inline-flex h-9 items-center justify-center rounded-lg bg-danger-600 px-4 text-sm font-semibold text-white hover:bg-danger-700 disabled:opacity-50"
              >
                {isApplyPending ? "Archiving..." : `Archive ${dryRunState.found ?? 0} Test Products`}
              </button>
            </form>
          </div>
        </div>
      ) : null}

      {applyState.status === "error" ? <p className="text-sm text-danger-600">{applyState.message}</p> : null}

      {applyState.status === "ok" ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Archived</dt>
              <dd className="text-lg font-semibold tabular-nums text-save-700">{applyState.archived}</dd>
            </div>
            <div className="rounded-lg border border-line/60 p-3">
              <dt className="text-ink-500">Skipped</dt>
              <dd className="text-lg font-semibold tabular-nums text-ink-900">{applyState.skipped}</dd>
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
