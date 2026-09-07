"use client";

/**
 * "Shopee Deal Freshness" admin section (task Part B section 21). Renders
 * server-fetched initial data immediately, then keeps itself current via
 * useShopeeFreshness.ts — manual "Recheck Now" per row, a batch
 * "Recheck Due Deals Now", and (best-effort, only while this exact tab is
 * open) the extension's hourly alarm relay.
 */

import { Badge, type BadgeTone } from "@/components/ui/Badge";
import { formatDateTime, formatPrice } from "@/lib/format";
import type { ShopeeDealFreshness, ShopeeDealFreshnessSummary } from "@/shopee/recheck";

import { useShopeeFreshness } from "./useShopeeFreshness";

const FRESHNESS_LABEL: Record<ShopeeDealFreshness, string> = { FRESH: "Fresh", DUE: "Due", OVERDUE: "Overdue" };
const FRESHNESS_TONE: Record<ShopeeDealFreshness, BadgeTone> = { FRESH: "save", DUE: "warn", OVERDUE: "danger" };

interface ShopeeFreshnessPanelProps {
  initialSummary: ShopeeDealFreshnessSummary;
}

export function ShopeeFreshnessPanel({ initialSummary }: ShopeeFreshnessPanelProps) {
  const freshness = useShopeeFreshness(initialSummary);
  const { summary } = freshness;

  return (
    <div className="space-y-4 rounded-xl border border-line bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">Shopee Deal Freshness</h2>
          <p className="mt-1 text-xs text-ink-500">
            Active Shopee deals are periodically re-verified — a genuine recheck (not staleness alone) is what
            expires or keeps a deal active. See the note below for when this can run automatically.
          </p>
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void freshness.refresh()}
            disabled={freshness.refreshing}
            className="rounded-lg border border-line px-3 py-1.5 text-xs font-semibold text-ink-700 hover:bg-canvas disabled:opacity-50"
          >
            {freshness.refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <button
            type="button"
            onClick={() => void freshness.recheckDueNow()}
            disabled={summary.due + summary.overdue === 0}
            className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Recheck Due Deals Now
          </button>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 sm:max-w-md">
        <SummaryStat label="Fresh" value={summary.fresh} tone="save" />
        <SummaryStat label="Due" value={summary.due} tone="warn" />
        <SummaryStat label="Overdue" value={summary.overdue} tone="danger" />
      </div>

      {summary.deals.length === 0 ? (
        <p className="text-xs text-ink-500">No active Shopee deals yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-line text-xs text-ink-500">
                <th scope="col" className="py-2 pr-4 font-medium">Product</th>
                <th scope="col" className="py-2 pr-4 font-medium">Price</th>
                <th scope="col" className="py-2 pr-4 font-medium">Freshness</th>
                <th scope="col" className="py-2 pr-4 font-medium">Last verified</th>
                <th scope="col" className="py-2 pr-4 font-medium">Activity</th>
                <th scope="col" className="py-2 pr-4 font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {summary.deals.map((deal) => {
                const rowActivity = freshness.activity[deal.dealId];

                return (
                  <tr key={deal.dealId} className="border-b border-line/60 text-xs">
                    <td className="py-2 pr-4 text-ink-900">{deal.productTitle}</td>
                    <td className="py-2 pr-4 tabular-nums text-ink-700">{formatPrice(deal.currentPrice)}</td>
                    <td className="py-2 pr-4">
                      <Badge tone={FRESHNESS_TONE[deal.freshness]}>{FRESHNESS_LABEL[deal.freshness]}</Badge>
                    </td>
                    <td className="py-2 pr-4 text-ink-500">{formatDateTime(deal.lastEvaluatedAt)}</td>
                    <td className="py-2 pr-4 text-ink-500">
                      {rowActivity?.status === "running" ? "Rechecking…" : (rowActivity?.outcomeLabel ?? "—")}
                    </td>
                    <td className="py-2 pr-4">
                      <button
                        type="button"
                        onClick={() => void freshness.recheckOne(deal)}
                        disabled={rowActivity?.status === "running"}
                        className="rounded-md border border-line px-2 py-1 text-xs font-semibold text-brand-600 hover:bg-canvas disabled:opacity-50"
                      >
                        Recheck Now
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-[11px] text-ink-400">
        The extension checks hourly, but can only act while this exact page is open in your browser — Chrome cannot
        be securely authenticated to Cheapskit with no admin tab open. Staleness alone never expires a deal; only a
        genuine recheck (out of stock, bad price, no longer qualifying) does.
      </p>
    </div>
  );
}

function SummaryStat({ label, value, tone }: { label: string; value: number; tone: BadgeTone }) {
  const toneClass = tone === "save" ? "text-save-600" : tone === "warn" ? "text-warn-600" : "text-danger-600";

  return (
    <div className="rounded-lg border border-line bg-canvas p-3">
      <p className="text-xs text-ink-500">{label}</p>
      <p className={`mt-1 text-lg font-bold tabular-nums ${toneClass}`}>{value}</p>
    </div>
  );
}
