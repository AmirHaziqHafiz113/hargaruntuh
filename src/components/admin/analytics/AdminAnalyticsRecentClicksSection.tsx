import Link from "next/link";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import type { AdminAnalyticsRecentClicksFilters, AdminAnalyticsRecentClicksResult } from "@/lib/admin/analytics/types";
import type { RawSearchParams } from "@/lib/admin/query";
import { formatDateTime } from "@/lib/format";

interface AdminAnalyticsRecentClicksSectionProps {
  result: AdminAnalyticsRecentClicksResult;
  filters: AdminAnalyticsRecentClicksFilters;
  searchParams: RawSearchParams;
}

/**
 * Raw click activity — the one section backed by TRUE DB-level pagination
 * (see getAdminAnalyticsRecentClicksPage, queries.ts), since it is not an
 * aggregate. Deliberately never renders IP, user agent, or any visitor
 * fingerprint: `affiliate_clicks` does not store any (see
 * supabase/migrations/0002_platform_foundation.sql's own privacy
 * commitment), and this table only ever surfaces the columns the task
 * explicitly names.
 */
export function AdminAnalyticsRecentClicksSection({ result, filters, searchParams }: AdminAnalyticsRecentClicksSectionProps) {
  const hasActiveFilters = filters.query.length > 0;

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Recent Clicks</h2>

      <form method="get" action="/admin/analytics" className="mb-3 flex flex-wrap items-end gap-3">
        {Object.entries(searchParams)
          .filter(([key]) => !key.startsWith("clicks"))
          .flatMap(([key, value]) => {
            const single = Array.isArray(value) ? value[0] : value;

            return single ? [{ key, value: single }] : [];
          })
          .map(({ key, value }) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}

        <div>
          <label htmlFor="clicks-q" className="mb-1 block text-xs font-medium text-ink-500">
            Search
          </label>
          <input
            id="clicks-q"
            name="clicksQ"
            type="search"
            defaultValue={filters.query}
            placeholder="Product, listing, merchant…"
            className="h-9 w-56 rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
          />
        </div>

        <div>
          <label htmlFor="clicks-order" className="mb-1 block text-xs font-medium text-ink-500">
            Time Order
          </label>
          <select
            id="clicks-order"
            name="clicksOrder"
            defaultValue={filters.order}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
          >
            <option value="desc">Newest First</option>
            <option value="asc">Oldest First</option>
          </select>
        </div>

        <button
          type="submit"
          className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-xs font-semibold text-white hover:bg-brand-600"
        >
          Apply
        </button>
      </form>

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Recent clicks are unavailable right now." />
      ) : result.clicks.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={hasActiveFilters ? "No clicks match this search." : "No clicks recorded for this range."}
          clearFiltersHref="/admin/analytics"
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[880px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-4 font-medium">Time</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Product / Listing</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Placement</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Campaign</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Referrer</th>
                  <th scope="col" className="py-2 font-medium">Deal</th>
                </tr>
              </thead>
              <tbody>
                {result.clicks.map((click) => (
                  <tr key={click.id} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                    <td className="py-2.5 pr-4 text-xs text-ink-500">{formatDateTime(click.clickedAt)}</td>
                    <td className="py-2.5 pr-4">
                      {click.productSlug ? (
                        <Link
                          href={`/products/${click.productSlug}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block max-w-48 truncate font-semibold text-ink-900 hover:text-brand-600"
                        >
                          {click.productName}
                        </Link>
                      ) : (
                        <p className="max-w-48 truncate font-semibold text-ink-900">{click.productName}</p>
                      )}
                      <p className="truncate text-xs text-ink-500">{click.listingTitle}</p>
                    </td>
                    <td className="py-2.5 pr-4 text-ink-700">{click.marketplaceName}</td>
                    <td className="py-2.5 pr-4 text-ink-700">{click.placement ?? <span className="text-ink-400">Unattributed</span>}</td>
                    <td className="py-2.5 pr-4 text-ink-700">{click.campaign ?? <span className="text-ink-400">Unattributed</span>}</td>
                    <td className="py-2.5 pr-4 text-ink-700">{click.referrer ?? <span className="text-ink-400">—</span>}</td>
                    <td className="py-2.5 text-ink-700">
                      {click.dealId ? (click.dealStatus ?? "—") : <span className="text-ink-400">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AdminAnalyticsPagination
            basePath="/admin/analytics"
            searchParams={searchParams}
            pageParam="clicksPage"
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
