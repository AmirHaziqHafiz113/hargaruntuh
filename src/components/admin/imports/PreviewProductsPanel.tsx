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
 * mislabel a genuinely non-MYR extracted price — the preview must show
 * whatever currency was actually extracted, honestly.
 */
function formatPreviewMoney(amount: number, currency: string): string {
  return `${currency} ${amount.toFixed(2)}`;
}

const PRODUCT_OUTCOME_LABEL: Record<string, string> = {
  confirmed_product: "Confirmed",
  probable_product: "Probable",
  not_product: "Not Product",
};

const PRODUCT_OUTCOME_CLASS: Record<string, string> = {
  confirmed_product: "font-semibold text-save-700",
  probable_product: "font-semibold text-warn-700",
  not_product: "text-ink-400",
};

const AVAILABILITY_LABEL: Record<string, string> = {
  in_stock: "In Stock",
  out_of_stock: "Out of Stock",
  preorder: "Preorder",
  backorder: "Backorder",
  unknown: "Unknown",
};

const EXTRACTION_METHOD_LABEL: Record<string, string> = {
  "json-ld": "JSON-LD",
  microdata: "Schema",
  meta: "Meta",
  "embedded-json": "Embedded JSON",
  heuristic: "HTML",
};

/** Reserved for the actual failure cases (task item 15) — never shown merely because a price is missing; see collector.ts's own "monitored" status for that case. */
const FAILURE_STATUS_LABEL: Record<string, string> = {
  fetch_failed: "Fetch Failed",
  extraction_failed: "Extraction Failed",
  validation_failed: "Validation Failed",
};

/** Only ever true for a value extract.ts itself produced (already http(s)-only, scope-checked) — checked again here before ever rendering it as a link. */
function isSafeHttpUrl(value: string): boolean {
  return value.startsWith("https://") || value.startsWith("http://");
}

function capitalize(value: string): string {
  return value.length > 0 ? value[0].toUpperCase() + value.slice(1) : value;
}

/**
 * Reads NOTHING from the database itself and writes NOTHING — a pure
 * client wrapper around previewProductsAction's own typed, ephemeral
 * result. No products/listings/price_history/deals/social_posts row is
 * ever created by this panel, directly or indirectly.
 *
 * Terminology: Product confirmation, current price, availability, and
 * extraction strategy are shown as SEPARATE columns rather than one
 * collapsed "Confirmed/Not Confirmed" flag — a confirmed, out-of-stock
 * product now reads "Product: Confirmed / Price: Unavailable /
 * Availability: Out of Stock" instead of a bare "Extraction Failed".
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
          <p className="text-sm text-ink-500">No eligible product pages to preview yet — run Discover Deals first.</p>
        ) : (
          <>
            <p className="text-xs text-ink-500 tabular-nums">
              Previewed {state.summary.previewedCount} of {state.summary.totalEligiblePages} known product pages —{" "}
              {state.summary.confirmedCount} confirmed, {state.summary.probableCount} probable,{" "}
              {state.summary.ingestionReadyCount} ready for future ingestion.
            </p>

            <div className="overflow-x-auto">
              <table className="w-full min-w-[1350px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-500">
                    <th scope="col" className="py-2 pr-4 font-medium">Title</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Price</th>
                    <th scope="col" className="py-2 pr-4 text-right font-medium">Reference Price</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Availability</th>
                    <th scope="col" className="py-2 pr-4 font-medium">SKU / Identity</th>
                    <th scope="col" className="py-2 pr-4 font-medium">Extraction</th>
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
                          <span className="text-danger-600">{FAILURE_STATUS_LABEL[row.status] ?? row.status}</span>
                        )}
                        {row.message ? <p className="text-[11px] text-ink-400">{row.message}</p> : null}
                        <p className="text-[11px] text-ink-400">
                          Discovery: {capitalize(row.discoveryPageType)} ({Math.round(row.discoveryConfidence * 100)}%)
                        </p>
                      </td>
                      <td className="py-2.5 pr-4 text-xs">
                        <p className={PRODUCT_OUTCOME_CLASS[row.productOutcome]}>
                          {PRODUCT_OUTCOME_LABEL[row.productOutcome] ?? row.productOutcome}
                        </p>
                        {row.ingestionReady ? <p className="text-[11px] text-save-600">Ready for ingestion</p> : null}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">
                        {row.priceObservable && row.currentPrice !== null && row.currency ? (
                          formatPreviewMoney(row.currentPrice, row.currency)
                        ) : (
                          <span className="text-ink-400" title={row.priceReason}>
                            Unavailable
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">
                        {row.referencePrice !== null && row.currency ? formatPreviewMoney(row.referencePrice, row.currency) : "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-ink-500">{row.availability ? AVAILABILITY_LABEL[row.availability] ?? row.availability : "—"}</td>
                      <td className="max-w-40 truncate py-2.5 pr-4 text-xs text-ink-500" title={row.identity ?? undefined}>
                        {row.sku ?? row.identity ?? "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-ink-500">
                        {row.extractionMethod ? EXTRACTION_METHOD_LABEL[row.extractionMethod] ?? row.extractionMethod : "—"}
                      </td>
                      <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">
                        {Math.round(row.confirmationConfidence * 100)}%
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
