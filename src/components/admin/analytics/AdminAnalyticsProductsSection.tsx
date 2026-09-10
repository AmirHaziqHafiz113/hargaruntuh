import Link from "next/link";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import {
  ADMIN_ANALYTICS_PRODUCT_SORT_MODES,
  type AdminAnalyticsProductFilters,
  type AdminAnalyticsProductSort,
  type AdminAnalyticsProductsResult,
} from "@/lib/admin/analytics/types";
import type { RawSearchParams } from "@/lib/admin/query";
import { formatDateTime, formatPrice } from "@/lib/format";

const SORT_LABELS: Record<AdminAnalyticsProductSort, string> = {
  clicks: "Most Clicks",
  latest: "Most Recent Click",
  name: "Name",
  price: "Price",
};

interface AdminAnalyticsProductsSectionProps {
  result: AdminAnalyticsProductsResult;
  filters: AdminAnalyticsProductFilters;
  searchParams: RawSearchParams;
}

/**
 * Top Products by click volume, within the page's shared date-range/
 * marketplace/placement/campaign filters (see AdminAnalyticsFilterBar). Its
 * own search/sort/page controls use the `products*`-prefixed params (see
 * src/lib/admin/analytics/filters.ts) so they never collide with Top Deals'
 * or Recent Clicks' identically-shaped controls on the same page.
 */
export function AdminAnalyticsProductsSection({ result, filters, searchParams }: AdminAnalyticsProductsSectionProps) {
  const hasActiveFilters = filters.query.length > 0;

  return (
    <div className="rounded-xl border border-line bg-surface p-4">
      <h2 className="mb-3 text-sm font-semibold text-ink-900">Top Products (Clicks)</h2>

      <form method="get" action="/admin/analytics" className="mb-3 flex flex-wrap items-end gap-3">
        {Object.entries(searchParams)
          .filter(([key]) => !key.startsWith("products"))
          .flatMap(([key, value]) => {
            const single = Array.isArray(value) ? value[0] : value;

            return single ? [{ key, value: single }] : [];
          })
          .map(({ key, value }) => (
            <input key={key} type="hidden" name={key} value={value} />
          ))}

        <div>
          <label htmlFor="products-q" className="mb-1 block text-xs font-medium text-ink-500">
            Search
          </label>
          <input
            id="products-q"
            name="productsQ"
            type="search"
            defaultValue={filters.query}
            placeholder="Product, listing, merchant…"
            className="h-9 w-56 rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
          />
        </div>

        <div>
          <label htmlFor="products-sort" className="mb-1 block text-xs font-medium text-ink-500">
            Sort By
          </label>
          <select
            id="products-sort"
            name="productsSort"
            defaultValue={filters.sort}
            className="h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink-900"
          >
            {ADMIN_ANALYTICS_PRODUCT_SORT_MODES.map((mode) => (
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
          Apply
        </button>
      </form>

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Top products are unavailable right now." />
      ) : result.products.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={hasActiveFilters ? "No products match this search." : "No clicks recorded for this range."}
          clearFiltersHref="/admin/analytics"
        />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead>
                <tr className="border-b border-line text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-4 font-medium">Product / Listing</th>
                  <th scope="col" className="py-2 pr-4 font-medium">Marketplace</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Price</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Clicks</th>
                  <th scope="col" className="py-2 pr-4 text-right font-medium">Unique Clicks</th>
                  <th scope="col" className="py-2 font-medium">Most Recent Click</th>
                </tr>
              </thead>
              <tbody>
                {result.products.map((product) => (
                  <tr key={product.listingId} className="border-b border-line/60 align-top last:border-0 hover:bg-canvas/60">
                    <td className="py-2.5 pr-4">
                      {product.productSlug ? (
                        <Link
                          href={`/admin/products?q=${encodeURIComponent(product.productName)}`}
                          className="block max-w-56 truncate font-semibold text-ink-900 hover:text-brand-600"
                        >
                          {product.productName}
                        </Link>
                      ) : (
                        <p className="max-w-56 truncate font-semibold text-ink-900">{product.productName}</p>
                      )}
                      <p className="truncate text-xs text-ink-500">{product.listingTitle}</p>
                    </td>
                    <td className="py-2.5 pr-4 text-ink-700">
                      {product.marketplaceName}
                      {product.hasActiveDeal && product.activeDealDiscountPercent !== null ? (
                        <span className="ml-1 text-xs text-save-600">-{product.activeDealDiscountPercent.toFixed(0)}%</span>
                      ) : null}
                    </td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-ink-900">{formatPrice(product.currentPrice)}</td>
                    <td className="py-2.5 pr-4 text-right font-semibold tabular-nums text-ink-900">{product.clicks}</td>
                    <td className="py-2.5 pr-4 text-right tabular-nums text-ink-500">{product.uniqueClicks}</td>
                    <td className="py-2.5 text-xs text-ink-500">{formatDateTime(product.latestClickAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <AdminAnalyticsPagination
            basePath="/admin/analytics"
            searchParams={searchParams}
            pageParam="productsPage"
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
