import Link from "next/link";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import {
  ADMIN_ANALYTICS_DEAL_SORT_MODES,
  ADMIN_ANALYTICS_DEAL_STATUS_FILTERS,
  type AdminAnalyticsDealFilters,
  type AdminAnalyticsDealSort,
  type AdminAnalyticsDealStatusFilter,
  type AdminAnalyticsDealsResult,
} from "@/lib/admin/analytics/types";
import type { RawSearchParams } from "@/lib/admin/query";
import { formatDateTime } from "@/lib/format";

const SORT_LABELS: Record<AdminAnalyticsDealSort, string> = {
  clicks: "Klik Terbanyak",
  score: "Skor Tertinggi",
  latest: "Klik Terkini",
};

const STATUS_LABELS: Record<AdminAnalyticsDealStatusFilter, string> = {
  all: "Semua Status",
  active: "Aktif",
  candidate: "Calon",
  expired: "Tamat Tempoh",
};

interface AdminAnalyticsDealsSectionProps {
  result: AdminAnalyticsDealsResult;
  filters: AdminAnalyticsDealFilters;
  searchParams: RawSearchParams;
}

/** Top Deals by click volume — same section-prefix isolation as AdminAnalyticsProductsSection (own `deals*` params). */
export function AdminAnalyticsDealsSection({ result, filters, searchParams }: AdminAnalyticsDealsSectionProps) {
  const hasActiveFilters = filters.query.length > 0 || filters.status !== "all";

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Deal Teratas (Klik)</h2>

      <form method="get" action="/admin/analytics" className="mb-3 flex flex-wrap items-end gap-3">
        {Object.entries(searchParams)
          .filter(([key]) => !key.startsWith("deals"))
          .flatMap(([key, value]) => {
            const single = Array.isArray(value) ? value[0] : value;

            return single ? [{ key, value: single }] : [];
          })
          .map(({ key, value }) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}

        <div>
          <label htmlFor="deals-q" className="mb-1 block text-xs font-medium text-ink-500">
            Cari
          </label>
          <input
            id="deals-q"
            name="dealsQ"
            type="search"
            defaultValue={filters.query}
            placeholder="Produk, listing…"
            className="h-9 w-56 rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
          />
        </div>

        <div>
          <label htmlFor="deals-status" className="mb-1 block text-xs font-medium text-ink-500">
            Status
          </label>
          <select
            id="deals-status"
            name="dealsStatus"
            defaultValue={filters.status}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
          >
            {ADMIN_ANALYTICS_DEAL_STATUS_FILTERS.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="deals-sort" className="mb-1 block text-xs font-medium text-ink-500">
            Susun Ikut
          </label>
          <select
            id="deals-sort"
            name="dealsSort"
            defaultValue={filters.sort}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
          >
            {ADMIN_ANALYTICS_DEAL_SORT_MODES.map((mode) => (
              <option key={mode} value={mode}>
                {SORT_LABELS[mode]}
              </option>
            ))}
          </select>
        </div>

        <button
          type="submit"
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-xs font-semibold text-white hover:bg-brand-600"
        >
          Guna
        </button>
      </form>

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.deals.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={hasActiveFilters ? "Tiada deal yang sepadan dengan carian ini." : "Tiada klik deal direkodkan untuk julat ini."}
          clearFiltersHref="/admin/analytics"
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-4 font-medium">Produk / Listing</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Status</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Skor</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Klik</th>
                  <th scope="col" className="py-2 font-medium">Klik Terkini</th>
                </tr>
              </thead>
              <tbody>
                {result.deals.map((deal) => (
                  <tr key={deal.dealId} className="border-b border-line/60 align-top last:border-0">
                    <td className="py-2.5 pr-4">
                      {deal.productSlug ? (
                        <Link
                          href={`/products/${deal.productSlug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block max-w-56 truncate font-semibold text-ink-900 hover:text-brand-600"
                        >
                          {deal.productName}
                        </Link>
                      ) : (
                        <p className="max-w-56 truncate font-semibold text-ink-900">{deal.productName}</p>
                      )}
                      <p className="truncate text-xs text-ink-500">{deal.listingTitle}</p>
                    </td>
                    <td className="py-2.5 pr-4 text-ink-700">{deal.marketplaceName}</td>
                    <td className="py-2.5 pr-4 text-ink-700">{STATUS_LABELS[deal.status as AdminAnalyticsDealStatusFilter] ?? deal.status}</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-ink-700">{deal.score.toFixed(2)}</td>
                    <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-ink-900">{deal.clicks}</td>
                    <td className="py-2.5 text-xs text-ink-500">{formatDateTime(deal.latestClickAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AdminAnalyticsPagination
            basePath="/admin/analytics"
            searchParams={searchParams}
            pageParam="dealsPage"
            page={result.page}
            totalPages={result.totalPages}
            total={result.total}
            pageSize={result.pageSize}
          />
        </>
      )}
    </div>
  );
}
