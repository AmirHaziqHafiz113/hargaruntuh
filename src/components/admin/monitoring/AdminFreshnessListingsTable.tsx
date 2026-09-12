import Link from "next/link";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { formatFreshnessAge } from "@/lib/admin/monitoring/freshness-rules";
import type { AdminFreshnessListingsResult, FreshnessFilter } from "@/lib/admin/monitoring/freshness-types";
import { formatPrice } from "@/lib/format";
import type { RawSearchParams } from "@/lib/admin/query";
import { cn } from "@/lib/utils";

interface AdminFreshnessListingsTableProps {
  result: AdminFreshnessListingsResult;
  searchParams: RawSearchParams;
}

const STATUS_BADGE: Record<string, string> = {
  FRESH: "bg-emerald-100 text-emerald-700",
  STALE: "bg-amber-100 text-amber-700",
  VERY_STALE: "bg-danger-100 text-danger-700",
  NEVER_CHECKED: "bg-ink-100 text-ink-600",
  MANUAL_REFRESH_REQUIRED: "bg-indigo-100 text-indigo-700",
};

const STATUS_LABEL: Record<string, string> = {
  FRESH: "Fresh",
  STALE: "Stale",
  VERY_STALE: "Very Stale",
  NEVER_CHECKED: "Never Checked",
  MANUAL_REFRESH_REQUIRED: "Manual Refresh Required",
};

/**
 * Task section 4/6: listing-level freshness table. "Manual Refresh
 * Required" (Shopee) is visually and textually distinct from
 * "Stale"/"Very Stale" — never implies an automatic recheck is merely
 * running late.
 *
 * "Last Observed" (accuracy pass, task Part E section 3) — `listings.
 * last_seen_at` means this listing was factually observed/persisted
 * through the ingestion boundary, NOT "the last time a scheduler checked
 * it." A website retailer's WATCH TARGET (discovered_pages.last_checked_at)
 * can be checked far more recently than any one of its listings was last
 * observed — those are related but different concepts, deliberately never
 * conflated here (see Scaling Health's separate "Retailer Targets Checked"
 * figure on the page this table renders on).
 */
export function AdminFreshnessListingsTable({ result, searchParams }: AdminFreshnessListingsTableProps) {
  if (result.status === "error") {
    return <AdminEmptyState tone="error" message="Listing freshness is unavailable right now." />;
  }

  if (result.rows.length === 0) {
    return <AdminEmptyState tone="empty-filtered" message="No listings match the current filters." clearFiltersHref="/admin/monitoring/freshness" />;
  }

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-line bg-surface">
        <table className="w-full min-w-[880px] text-left text-sm">
          <thead>
            <tr className="border-b border-line text-xs text-ink-500">
              <th scope="col" className="py-2 pl-4 pr-4 font-medium">Product</th>
              <th scope="col" className="py-2 pr-4 font-medium">Source</th>
              <th scope="col" className="py-2 pr-4 font-medium">Current Price</th>
              <th scope="col" className="py-2 pr-4 font-medium">Last Observed</th>
              <th scope="col" className="py-2 pr-4 font-medium">Age</th>
              <th scope="col" className="py-2 pr-4 font-medium">Freshness</th>
              <th scope="col" className="py-2 pr-4 font-medium">Refresh Method</th>
              <th scope="col" className="py-2 pr-4 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((row) => (
              <tr key={row.listingId} className="border-b border-line/60 last:border-0">
                <td className="max-w-56 truncate py-2 pl-4 pr-4 text-ink-900">
                  {row.productSlug ? (
                    <Link href={`/products/${row.productSlug}`} target="_blank" className="hover:text-brand-600 hover:underline">
                      {row.productName}
                    </Link>
                  ) : (
                    row.productName
                  )}
                </td>
                <td className="py-2 pr-4 text-ink-700">{row.marketplaceName}</td>
                <td className="py-2 pr-4 tabular-nums text-ink-900">{formatPrice(row.currentPrice)}</td>
                <td className="py-2 pr-4 text-ink-500">{row.lastSeenAt ? new Date(row.lastSeenAt).toLocaleString("en-US") : "Never"}</td>
                <td className="py-2 pr-4 tabular-nums text-ink-500">{formatFreshnessAge(row.ageMs)}</td>
                <td className="py-2 pr-4">
                  <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold", STATUS_BADGE[row.status])}>
                    {row.shopeeQueueLabel ?? STATUS_LABEL[row.status]}
                  </span>
                </td>
                <td className="py-2 pr-4 text-xs text-ink-500">{row.refreshMethod}</td>
                <td className="py-2 pr-4 text-xs text-ink-500">{row.isActive ? "Active" : "Inactive"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <AdminAnalyticsPagination
        basePath="/admin/monitoring/freshness"
        searchParams={searchParams}
        pageParam="page"
        page={result.page}
        totalPages={result.totalPages}
        total={result.total}
        pageSize={result.pageSize}
      />
    </div>
  );
}

export type { FreshnessFilter };
