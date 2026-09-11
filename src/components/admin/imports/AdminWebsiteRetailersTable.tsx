import Link from "next/link";

import { AddWatchUrlForm } from "@/components/admin/imports/AddWatchUrlForm";
import { CollectProductsButton } from "@/components/admin/imports/CollectProductsButton";
import { DeleteRetailerButton } from "@/components/admin/imports/DeleteRetailerButton";
import { ManageSourceButton } from "@/components/admin/imports/ManageSourceButton";
import { RestoreRetailerButton } from "@/components/admin/imports/RestoreRetailerButton";
import { ScanNowButton } from "@/components/admin/imports/ScanNowButton";
import { Badge } from "@/components/ui/Badge";
import { deriveRetailerDisplayStatus, NEEDS_ATTENTION_EXPLANATION, RETAILER_STATUS_LABELS } from "@/lib/admin/imports/retailer-status";
import { statusBadgeTone } from "@/lib/admin/status-badge";
import type { AdminSourceRow } from "@/lib/admin/imports/types";
import { formatTimeAgo } from "@/lib/format";
import type { RetailerDiscoveryMode } from "@/watcher/retailer-discovery-mode";

/** Generic Website Retailer discovery (task Part A section 6/8) — concise, future-proof labels; never a retailer name. */
const DISCOVERY_MODE_LABELS: Record<RetailerDiscoveryMode, string> = {
  DEAL_HUB: "Deal pages",
  CATALOG_FALLBACK: "Catalog fallback",
  PRODUCT_FALLBACK: "Product fallback",
  CATALOG_CANDIDATE: "Catalog candidate",
  PRODUCT_CANDIDATE: "Product candidate",
  MANUAL: "Manual URL",
  UNSUPPORTED: "Unsupported",
};

interface AdminWebsiteRetailersTableProps {
  /** Every web-crawl source — both active and archived; this component splits them itself so the normal table never needs a second data fetch. */
  sources: AdminSourceRow[];
}

/** Only ever true for a value this admin area itself wrote via src/operations/retailers/url.ts, which accepts nothing but http(s) — checked again here anyway before ever rendering it as a link, never trusting stored data by itself. */
function isSafeHttpUrl(value: string): boolean {
  return value.startsWith("https://") || value.startsWith("http://");
}

const STATUS_BADGE_KEY: Record<string, string> = {
  watching: "healthy",
  no_deal_pages: "inactive",
  paused: "inactive",
  needs_attention: "attention",
};

/**
 * The NORMAL Website-retailer surface (Step 0 Part 5) — the only table a
 * normal admin needs for the "Add Retailer -> Cheapskit handles everything"
 * journey. Deliberately does NOT show: scheduler interval/next-run/last-
 * claimed/Manage Schedule (those are legacy batch-collector concepts, Part
 * 11 — still shown, unchanged, in AdminSourcesTable for Shopee/feed/api
 * sources, which this component never renders), Discover Site / Find Deal
 * Pages as two separate buttons (replaced by the one ScanNowButton, Part
 * 3), or Add Watch URL / Collect Products / View Discovered Pages inline
 * (all moved into Manage → Advanced or this row's own Advanced disclosure,
 * Part 6).
 *
 * Status/Deal pages/Last checked are all DERIVED from data the existing
 * Sources query already loads (retailer-status.ts) — no migration.
 */
export function AdminWebsiteRetailersTable({ sources }: AdminWebsiteRetailersTableProps) {
  const active = sources.filter((source) => source.isActive);
  const archived = sources.filter((source) => !source.isActive);

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-ink-500">
              <th scope="col" className="py-2 pr-4 font-medium">Retailer</th>
              <th scope="col" className="py-2 pr-4 font-medium">Status</th>
              <th scope="col" className="py-2 pr-4 font-medium">Mode</th>
              <th scope="col" className="py-2 pr-4 text-right font-medium">Watch Targets</th>
              <th scope="col" className="py-2 pr-4 font-medium">Last Checked</th>
              <th scope="col" className="py-2 font-medium">Actions</th>
            </tr>
          </thead>
          <tbody>
            {active.map((source) => {
              const status = deriveRetailerDisplayStatus({
                isActive: source.isActive,
                watchTargetCount: source.watchTargetCount,
                hasDiscoveryActivity: source.hasDiscoveryActivity,
              });
              const needsAttentionReason =
                status === "needs_attention" ? (source.discoveryModeReason ?? NEEDS_ATTENTION_EXPLANATION) : null;
              // Prefer the sale-watch-target timestamp when one exists (the
              // most specific, "this exact deal hub was last checked"
              // signal); fall back to the BROADER "any scan activity at
              // all" timestamp so a retailer stuck at "Needs Attention"
              // still shows a real age instead of a perpetual "Never" —
              // see retailer-status.ts's own doc for why these two signals
              // are deliberately different.
              const lastCheckedAt = source.lastWatchCheckedAt ?? source.lastAnyActivityAt;

              return (
                <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                  <td className="py-2.5 pr-4">
                    <p className="font-semibold text-ink-900">{source.name}</p>
                    <p className="max-w-72 truncate text-xs text-ink-500">
                      {source.rootUrl ? (
                        isSafeHttpUrl(source.rootUrl) ? (
                          <a href={source.rootUrl} target="_blank" rel="noopener noreferrer" className="hover:text-brand-600 hover:underline">
                            {source.rootUrl}
                          </a>
                        ) : (
                          source.rootUrl
                        )
                      ) : (
                        "Configuration incomplete"
                      )}
                    </p>
                  </td>
                  <td className="py-2.5 pr-4">
                    <Badge tone={statusBadgeTone(STATUS_BADGE_KEY[status])}>{RETAILER_STATUS_LABELS[status]}</Badge>
                    {needsAttentionReason ? (
                      <p className="mt-1 max-w-56 text-[11px] text-ink-500">{needsAttentionReason}</p>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-4 text-xs text-ink-700">
                    {source.discoveryMode ? DISCOVERY_MODE_LABELS[source.discoveryMode] : "—"}
                  </td>
                  <td className="py-2.5 pr-4 text-right tabular-nums">{source.watchTargetCount}</td>
                  <td className="py-2.5 pr-4 text-xs text-ink-500">
                    {lastCheckedAt ? formatTimeAgo(lastCheckedAt) : "Never"}
                  </td>
                  <td className="py-2.5">
                    {source.rootUrl ? (
                      <div className="space-y-1.5">
                        <div className="flex flex-wrap gap-1.5">
                          <ScanNowButton sourceId={source.sourceId} sourceName={source.name} />
                          <ManageSourceButton
                            sourceId={source.sourceId}
                            sourceName={source.name}
                            isActive={source.isActive}
                            rootUrl={source.rootUrl}
                          />
                          <DeleteRetailerButton sourceId={source.sourceId} sourceName={source.name} />
                        </div>

                        <details className="pt-0.5">
                          <summary className="cursor-pointer text-[11px] font-semibold text-ink-500">Advanced ▾</summary>
                          <div className="mt-1.5 space-y-1.5">
                            <p className="text-[11px] text-ink-500">
                              Deal hubs: {source.dealPageCount} · Catalog targets: {source.categoryPageCount} · Product
                              pool: {source.productPageCount} · Discovery candidates:{" "}
                              {source.rawCategoryCandidateCount + source.rawProductCandidateCount}
                            </p>
                            {source.discoveryModeReason ? (
                              <p className="text-[11px] text-ink-500">Last discovery result: {source.discoveryModeReason}</p>
                            ) : null}
                            <AddWatchUrlForm sourceId={source.sourceId} />
                            <CollectProductsButton sourceId={source.sourceId} sourceName={source.name} />
                            <Link
                              href={`/admin/sources/${source.sourceId}/discovery`}
                              className="block text-[11px] font-semibold text-brand-600 underline"
                            >
                              View Discovered Pages
                            </Link>
                            <Link href="/admin/watcher/diagnostic" className="block text-[11px] font-semibold text-brand-600 underline">
                              Watch Diagnostic
                            </Link>
                          </div>
                        </details>
                      </div>
                    ) : (
                      <p className="max-w-40 text-[11px] text-ink-400">Configuration incomplete</p>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {archived.length > 0 ? (
        <details>
          <summary className="cursor-pointer text-xs font-semibold text-ink-500">
            Archived Retailers ({archived.length})
          </summary>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full min-w-[600px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-4 font-medium">Retailer</th>
                  <th scope="col" className="py-2 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody>
                {archived.map((source) => (
                  <tr key={source.sourceId} className="border-b border-line/60 align-top last:border-0">
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-ink-500">{source.name}</p>
                      <p className="max-w-72 truncate text-xs text-ink-400">{source.rootUrl ?? "Configuration incomplete"}</p>
                    </td>
                    <td className="py-2.5">
                      <RestoreRetailerButton sourceId={source.sourceId} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      ) : null}
    </div>
  );
}
