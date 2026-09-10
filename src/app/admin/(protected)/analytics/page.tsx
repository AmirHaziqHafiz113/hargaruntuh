import type { Metadata } from "next";

import { AdminAnalyticsBreakdownList } from "@/components/admin/analytics/AdminAnalyticsBreakdownList";
import { AdminAnalyticsDailySeriesTable } from "@/components/admin/analytics/AdminAnalyticsDailySeriesTable";
import { AdminAnalyticsDealsSection } from "@/components/admin/analytics/AdminAnalyticsDealsSection";
import { AdminAnalyticsFilterBar } from "@/components/admin/analytics/AdminAnalyticsFilterBar";
import { AdminAnalyticsProductsSection } from "@/components/admin/analytics/AdminAnalyticsProductsSection";
import { AdminAnalyticsRecentClicksSection } from "@/components/admin/analytics/AdminAnalyticsRecentClicksSection";
import { AdminAnalyticsSocialCampaignsSection } from "@/components/admin/analytics/AdminAnalyticsSocialCampaignsSection";
import { AdminAnalyticsTabs } from "@/components/admin/analytics/AdminAnalyticsTabs";
import { AdminAnalyticsTrendChart } from "@/components/admin/analytics/AdminAnalyticsTrendChart";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { granularityForPreset } from "@/lib/admin/analytics/date-range";
import {
  parseAdminAnalyticsDealFilters,
  parseAdminAnalyticsProductFilters,
  parseAdminAnalyticsRecentClicksFilters,
  parseAdminAnalyticsSharedFilters,
  parseAdminAnalyticsTab,
} from "@/lib/admin/analytics/filters";
import { getAdminAnalyticsPageData } from "@/lib/admin/analytics/queries";

export const metadata: Metadata = {
  title: "Admin Analytics",
  robots: { index: false, follow: false },
};

/**
 * Built entirely on `affiliate_clicks` (supabase/migrations/0002_platform_foundation.sql)
 * — CLICKS ONLY. Cheapskit does not yet receive marketplace conversion
 * data, so nothing on this page is or ever implies a conversion, a sale, a
 * commission, or revenue figure — every number here is a count of outbound
 * clicks through /go/[listingId], full stop.
 *
 * Protection and `dynamic = "force-dynamic"` are inherited from the
 * (protected) route group's layout. Reading `searchParams` already opts
 * this page into per-request dynamic rendering regardless.
 */
export default async function AdminAnalyticsPage(props: PageProps<"/admin/analytics">) {
  const rawSearchParams = await props.searchParams;

  const sharedFilters = parseAdminAnalyticsSharedFilters(rawSearchParams);
  const productFilters = parseAdminAnalyticsProductFilters(rawSearchParams);
  const dealFilters = parseAdminAnalyticsDealFilters(rawSearchParams);
  const recentClicksFilters = parseAdminAnalyticsRecentClicksFilters(rawSearchParams);
  const activeTab = parseAdminAnalyticsTab(rawSearchParams);

  // ONE shared fetch, reused across every tab below — switching tabs never
  // re-queries anything; it only changes which already-fetched sections of
  // `data` get rendered (Admin IA cleanup, section 5C: "do not create five
  // separate expensive versions of the same DB query").
  const data = await getAdminAnalyticsPageData(sharedFilters, productFilters, dealFilters, recentClicksFilters);

  const trendGranularity = granularityForPreset(sharedFilters.range.preset);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Analytics</h1>
        <p className="mt-1 text-sm text-ink-500">
          Outbound affiliate clicks through /go/[listingId] — not sales or commission. Cheapskit does not yet
          receive conversion data from marketplaces.
        </p>
      </div>

      {data.aggregation.status === "ok" && data.aggregation.truncated ? (
        <div className="rounded-xl border border-warn-600/20 bg-warn-50 p-4 text-sm text-warn-800">
          Trend, Top Products, Top Deals, and the Marketplace/Placement/Campaign breakdowns are based on only the{" "}
          {data.aggregation.analyzedCount.toLocaleString("en-US")} most recent clicks out of{" "}
          {data.aggregation.totalInRange.toLocaleString("en-US")} actual clicks in this range — not complete data.
          Exact-count metrics (Today / 7 Days / 30 Days) are unaffected.
        </div>
      ) : null}

      <AdminAnalyticsTabs activeTab={activeTab} searchParams={rawSearchParams} />

      {activeTab === "overview" ? (
        <>
          <AdminAnalyticsFilterBar
            filters={sharedFilters}
            availablePlacements={data.availablePlacements}
            availableCampaigns={data.availableCampaigns}
          />

          <MetricCardGroup
            title="Click Summary"
            metrics={[
              { label: "Today (MYT)", metric: data.summary.clicksToday },
              { label: "Today — Unique", metric: data.summary.uniqueClicksToday },
              { label: "Last 7 Days", metric: data.summary.clicksLast7Days },
              { label: "Last 7 Days — Unique", metric: data.summary.uniqueClicksLast7Days },
              { label: "Last 30 Days", metric: data.summary.clicksLast30Days },
              { label: "Last 30 Days — Unique", metric: data.summary.uniqueClicksLast30Days },
              {
                label: "Unique Listings (selected range)",
                metric: data.summary.uniqueClickedListings,
              },
              {
                label: "Unique Products (selected range)",
                metric: data.summary.uniqueClickedProducts,
              },
            ]}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-500">Top Marketplace (selected range)</p>
              <p className="mt-1 text-lg font-bold text-ink-900">
                {data.summary.topMarketplace ? data.summary.topMarketplace.name : "—"}
              </p>
              {data.summary.topMarketplace ? (
                <p className="text-xs text-ink-500 tabular-nums">{data.summary.topMarketplace.clicks} clicks</p>
              ) : null}
            </div>
            <div className="rounded-xl border border-line bg-surface p-4">
              <p className="text-xs text-ink-500">Top Product (selected range)</p>
              <p className="mt-1 truncate text-lg font-bold text-ink-900">
                {data.summary.topProduct ? data.summary.topProduct.name : "—"}
              </p>
              {data.summary.topProduct ? (
                <p className="text-xs text-ink-500 tabular-nums">{data.summary.topProduct.clicks} clicks</p>
              ) : null}
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">Click Trend</h2>
            {data.trend.status === "ok" ? (
              <AdminAnalyticsTrendChart buckets={data.trend.buckets} granularity={trendGranularity} />
            ) : (
              <p className="text-sm text-ink-500">Trend is unavailable right now.</p>
            )}
          </div>
        </>
      ) : null}

      {activeTab === "products" ? (
        <AdminAnalyticsProductsSection result={data.products} filters={productFilters} searchParams={rawSearchParams} />
      ) : null}

      {activeTab === "deals" ? (
        <AdminAnalyticsDealsSection result={data.deals} filters={dealFilters} searchParams={rawSearchParams} />
      ) : null}

      {activeTab === "sources" ? (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-line bg-surface p-4">
              <h2 className="mb-3 text-sm font-semibold text-ink-900">By Marketplace</h2>
              {data.marketplaceBreakdown.status === "ok" ? (
                <AdminAnalyticsBreakdownList
                  entries={data.marketplaceBreakdown.entries.map((entry) => ({
                    label: entry.marketplaceName,
                    clicks: entry.clicks,
                    uniqueClicks: entry.uniqueClicks,
                    percentage: entry.percentage,
                  }))}
                  emptyMessage="No clicks recorded for this range."
                />
              ) : (
                <p className="text-sm text-ink-500">Unavailable right now.</p>
              )}
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <h2 className="mb-3 text-sm font-semibold text-ink-900">By Placement</h2>
              {data.placementBreakdown.status === "ok" ? (
                <AdminAnalyticsBreakdownList
                  entries={data.placementBreakdown.entries.map((entry) => ({
                    label: entry.label ?? "Unattributed",
                    clicks: entry.clicks,
                    uniqueClicks: entry.uniqueClicks,
                    percentage: entry.percentage,
                  }))}
                  emptyMessage="No clicks recorded for this range."
                />
              ) : (
                <p className="text-sm text-ink-500">Unavailable right now.</p>
              )}
            </div>

            <div className="rounded-xl border border-line bg-surface p-4">
              <h2 className="mb-3 text-sm font-semibold text-ink-900">By Category</h2>
              {data.categoryBreakdown.status === "ok" ? (
                <AdminAnalyticsBreakdownList
                  entries={data.categoryBreakdown.entries.map((entry) => ({
                    label: entry.categoryName,
                    clicks: entry.clicks,
                    uniqueClicks: entry.uniqueClicks,
                    percentage: entry.percentage,
                  }))}
                  emptyMessage="No clicks recorded for this range."
                />
              ) : (
                <p className="text-sm text-ink-500">Unavailable right now.</p>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">Daily Clicks — Last 30 Days</h2>
            {data.dailySeries.status === "ok" ? (
              <AdminAnalyticsDailySeriesTable days={data.dailySeries.days} />
            ) : (
              <p className="text-sm text-ink-500">Unavailable right now.</p>
            )}
          </div>

          <AdminAnalyticsRecentClicksSection
            result={data.recentClicks}
            filters={recentClicksFilters}
            searchParams={rawSearchParams}
          />
        </>
      ) : null}

      {activeTab === "campaigns" ? (
        <>
          <div className="rounded-xl border border-line bg-surface p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink-900">By Campaign</h2>
            {data.campaignBreakdown.status === "ok" ? (
              <AdminAnalyticsBreakdownList
                entries={data.campaignBreakdown.entries.map((entry) => ({
                  label: entry.label ?? "Unattributed",
                  clicks: entry.clicks,
                  uniqueClicks: entry.uniqueClicks,
                  percentage: entry.percentage,
                }))}
                emptyMessage="No clicks recorded for this range."
              />
            ) : (
              <p className="text-sm text-ink-500">Unavailable right now.</p>
            )}
          </div>

          <AdminAnalyticsSocialCampaignsSection result={data.socialCampaigns} />
        </>
      ) : null}
    </div>
  );
}
