"use client";

import { useActionState } from "react";

import { previewProductsAction } from "@/lib/admin/retailers/preview-actions";
import { IDLE_PREVIEW_PRODUCTS_STATE } from "@/lib/admin/retailers/preview-types";

interface PreviewProductsPanelProps {
  sourceId: string;
}

/**
 * Deliberately NOT src/lib/format.ts's formatPrice — that helper always
 * prepends "RM" (this site is Malaysia-first everywhere else), which would
 * mislabel a genuinely non-MYR extracted price (task item 2's "do not
 * silently guess currency" — the preview must show whatever currency was
 * actually extracted, honestly).
 */
function formatPreviewMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(2)}`;
}

const STATUS_LABEL: Record<string, string> = {
  ok: "OK",
  fetch_failed: "Fetch Failed",
  extraction_failed: "Extraction Failed",
  validation_failed: "Validation Failed",
};

function capitalize(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}

/** Only ever true for a value extract.ts itself produced (already http(s)-only, scope-checked) — checked again here before ever rendering it as a link. */
function isSafeHttpUrl(value: string): boolean {
  return value.startsWith("https://") || value.startsWith("http://");
}

/**
 * Reads NOTHING from the database itself and writes NOTHING — a pure
 * client wrapper around previewProductsAction's own typed, ephemeral
 * result (task item 15/16). No products/listings/price_history/deals/
 * social_posts row is ever created by this panel, directly or indirectly.
 */
export function PreviewProductsPanel({ sourceId }: PreviewProductsPanelProps) {
  const boundAction = previewProductsAction.bind(null, sourceId);
  const [state, formAction, isPending] = useActionState(boundAction, IDLE_PREVIEW_PRODUCTS_STATE);

  return (
    <div className="space-y-3 rounded-xl border border-line bg-surface p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Preview Products</h2>
          <p className="text-xs text-ink-500">
            Fetches a bounded batch of product pages and extracts listing data — nothing is saved.
          </p>
        </div>

        <form action={formAction}>
          <button
            type="submit"
            disabled={isPending}
            className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600 disabled:opacity-50"
          >
            {isPending ? "Previewing..." : "Preview Products"}
          </button>
        </form>
      </div>

      {state.status === "error" ? <p className="text-sm text-danger-600">{state.message}</p> : null}

      {state.status === "ok" ? (
        state.rows.length === 0 ? (
          <p className="text-sm text-ink-500">No eligible product pages to preview yet — run Discover Site first.</p>
        ) : (
          <>
            <p className="text-xs text-ink-500 tabular-nums">
              Previewed {state.summary.previewedCount} of {state.summary.totalEligiblePages} known product pages —{" "}
              {state.summary.okCount} extracted successfully, {state.summary.confirmedCount} content-confirmed as real
              products.
            </p>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1250px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-500">
                    <th scope="col" className="py-2 pr-4 font-medium">Title</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Discovery / Extraction</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Current Price</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Reference Price</th>
                    <th scope="col" className="py-2 pr-4 font-medium">SKU / Identity</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Availability</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Method</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Confidence</th>
                    <th scope="col" className="py-2 font-medium">Product URL</th>
                  </tr>
                </thead>
                <tbody>
                  {state.rows.map((row) => (
                    <tr key={row.discoveredPageId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                      <td className="py-2.5 pr-4">
                        {row.title ? (
                          <span className="text-ink-900">{row.title}</span>
                        ) : (
                          <span className="text-danger-600">{STATUS_LABEL[row.status] ?? row.status}</span>
                        )}
                        {row.message ? <p className="text-[11px] text-ink-400">{row.message}</p> : null}
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        <p className="text-ink-500">
                          Discovery: {capitalize(row.discoveryPageType)} ({Math.round(row.discoveryConfidence * 100)}%)
                        </p>
                        <p className={row.confirmedProduct ? "font-semibold text-save-700" : "text-ink-400"}>
                          Extraction: {row.confirmedProduct ? "Confirmed Product" : "Not Confirmed"}
                        </p>
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                        {row.currentPrice !== null && row.currency ? formatPreviewMoney(row.currentPrice, row.currency) : "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">
                        {row.referencePrice !== null && row.currency ? formatPreviewMoney(row.referencePrice, row.currency) : "—"}
                      </td>
                      <td className="max-w-40 truncate py-2.5 pr-4 text-xs text-ink-500" title={row.identity ?? undefined}>
                        {row.sku ?? row.identity ?? "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-ink-500">{row.availability ?? "—"}</td>
                      <td className="py-2.5 pr-4 text-ink-500">{row.extractionMethod ?? "—"}</td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">
                        {row.confidence !== null ? `${Math.round(row.confidence * 100)}%` : "—"}
                      </td>
                      <td className="max-w-56 truncate py-2.5 text-xs">
                        {isSafeHttpUrl(row.pageUrl) ? (
                          <a
                            href={row.pageUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="truncate text-ink-500 hover:text-brand-600 hover:underline"
                          >
                            {row.pageUrl}
                          </a>
                        ) : (
                          <span className="text-ink-500">{row.pageUrl}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )
      ) : null}
    </div>
  );
}
