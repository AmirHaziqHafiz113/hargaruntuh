import type { Metadata } from "next";
import Link from "next/link";

import { AdminBarChart } from "@/components/admin/charts/AdminBarChart";
import { AdminChartCard } from "@/components/admin/charts/AdminChartCard";
import { AdminDonutChart } from "@/components/admin/charts/AdminDonutChart";
import { AdminLineChart } from "@/components/admin/charts/AdminLineChart";
import { AdminAnalyticsBreakdownList } from "@/components/admin/analytics/AdminAnalyticsBreakdownList";
import { AdminAnalyticsDealsSection } from "@/components/admin/analytics/AdminAnalyticsDealsSection";
import { AdminAnalyticsFilterBar } from "@/components/admin/analytics/AdminAnalyticsFilterBar";
import { AdminAnalyticsInsights } from "@/components/admin/analytics/AdminAnalyticsInsights";
import { AdminAnalyticsKpiRow, metricValueToDisplay } from "@/components/admin/analytics/AdminAnalyticsKpiRow";
import { AdminAnalyticsProductsSection } from "@/components/admin/analytics/AdminAnalyticsProductsSection";
import { AdminAnalyticsRecentClicksSection } from "@/components/admin/analytics/AdminAnalyticsRecentClicksSection";
import { AdminAnalyticsSocialCampaignsSection } from "@/components/admin/analytics/AdminAnalyticsSocialCampaignsSection";
import { AdminAnalyticsTabs } from "@/components/admin/analytics/AdminAnalyticsTabs";
import type { AnalyticsRangePreset } from "@/lib/admin/analytics/date-range";
import {
  buildAdminAnalyticsRangeHref,
  buildAdminAnalyticsTabHref,
  parseAdminAnalyticsDealFilters,
  parseAdminAnalyticsProductFilters,
  parseAdminAnalyticsRecentClicksFilters,
  parseAdminAnalyticsSharedFilters,
  parseAdminAnalyticsTab,
} from "@/lib/admin/analytics/filters";
import { formatPeriodOverPeriodChange, toBarChartData, toClickActivityLineChart, toDonutChartData } from "@/lib/admin/analytics/chart-dtos";
import { buildAnalyticsInsights } from "@/lib/admin/analytics/insights";
import { getAdminAnalyticsPageData } from "@/lib/admin/analytics/queries";

export const metadata: Metadata = {
  title: "Admin Analytics",
  robots: { index: false, follow: false },
};

const QUICK_RANGE_PRESETS: AnalyticsRangePreset[] = ["7d", "30d", "90d"];
const QUICK_RANGE_LABELS: Record<AnalyticsRangePreset, string> = {
  today: "Today",
  "7d": "7 Days",
  "30d": "30 Days",
  "90d": "90 Days",
  custom: "Custom",
};

const TOP_CHART_ITEM_COUNT = 8;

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

  // -----------------------------------------------------------------------
  // Chart DTOs — every value here is a plain string/number/array, computed
  // server-side, before being handed to a "use client" chart component
  // (task section 15). Reused across tabs from the SAME data/range.
  // -----------------------------------------------------------------------
  const lineChart = data.rangeDailySeries.status === "ok" ? toClickActivityLineChart(data.rangeDailySeries.days) : null;
  const sourceDonut = data.sourceBreakdown.status === "ok" ? toDonutChartData(data.sourceBreakdown.entries, "Unattributed", "No click data for this period yet.") : null;
  const deviceDonut = data.deviceBreakdown.status === "ok" ? toDonutChartData(data.deviceBreakdown.entries, "Unattributed", "No device data for this period yet.") : null;
  const marketplaceBar =
    data.marketplaceBreakdown.status === "ok"
      ? toBarChartData(
          data.marketplaceBreakdown.entries.map((entry) => ({ id: entry.marketplaceSlug, label: entry.marketplaceName, value: entry.clicks })),
          "clicks",
          "No click data for this period yet."
        )
      : null;
  const campaignBar =
    data.campaignBreakdown.status === "ok"
      ? toBarChartData(
          data.campaignBreakdown.entries.map((entry) => ({ id: entry.label ?? "unattributed", label: entry.label ?? "Unattributed", value: entry.clicks })),
          "clicks",
          "No campaign data for this period yet."
        )
      : null;
  const placementBar =
    data.placementBreakdown.status === "ok"
      ? toBarChartData(
          data.placementBreakdown.entries.map((entry) => ({ id: entry.label ?? "unattributed", label: entry.label ?? "Unattributed", value: entry.clicks })),
          "clicks",
          "No placement data for this period yet."
        )
      : null;
  const categoryBar =
    data.categoryBreakdown.status === "ok"
      ? toBarChartData(
          data.categoryBreakdown.entries.map((entry) => ({ id: entry.categorySlug, label: entry.categoryName, value: entry.clicks })),
          "clicks",
          "No category data for this period yet."
        )
      : null;
  // "Top by clicks" charts reuse the already-enriched Products/Deals table
  // rows (no extra query) — accurate for the common default view (no
  // search applied, sorted by clicks, page 1); a documented, honest
  // simplification when the admin has changed those table-local filters
  // (see the redesign's final report).
  const topProductsBar =
    data.products.status === "ok"
      ? toBarChartData(
          data.products.products.slice(0, TOP_CHART_ITEM_COUNT).map((product) => ({ id: product.listingId, label: product.productName, value: product.clicks })),
          "clicks",
          "No product clicks for this period yet."
        )
      : null;
  const topDealsBar =
    data.deals.status === "ok"
      ? toBarChartData(
          data.deals.deals.slice(0, TOP_CHART_ITEM_COUNT).map((deal) => ({ id: deal.dealId, label: deal.productName, value: deal.clicks })),
          "clicks",
          "No deal clicks for this period yet."
        )
      : null;

  const insights = buildAnalyticsInsights({
    sourceBreakdown: data.sourceBreakdown.status === "ok" ? data.sourceBreakdown.entries : null,
    deviceBreakdown: data.deviceBreakdown.status === "ok" ? data.deviceBreakdown.entries : null,
    marketplaceBreakdown: data.marketplaceBreakdown.status === "ok" ? data.marketplaceBreakdown.entries : null,
    topProduct: data.summary.topProduct,
  });

  const totalClicksDisplay = metricValueToDisplay(data.summary.totalClicksInRange);
  const previousPeriodTrend =
    data.summary.totalClicksInRange.status === "ok" && data.summary.previousPeriodTotalClicks.status === "ok"
      ? formatPeriodOverPeriodChange(data.summary.totalClicksInRange.value, data.summary.previousPeriodTotalClicks.value)
      : null;
  const uniqueVisitorsDisplay = metricValueToDisplay(data.summary.uniqueVisitorsInRange);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Analytics</h1>
        <p className="mt-1 text-sm text-ink-500">Understand where Cheapskit traffic comes from and which deals attract clicks.</p>
        <p className="mt-1 text-xs text-ink-400">
          Outbound affiliate clicks through /go/[listingId] — not sales or commission. Cheapskit does not yet receive
          conversion data from marketplaces.
        </p>
      </div>

      {data.aggregation.status === "ok" && data.aggregation.truncated ? (
        <div className="rounded-xl border border-warn-600/20 bg-warn-50 p-4 text-sm text-warn-800">
          Charts, tables, and breakdowns below are based on only the {data.aggregation.analyzedCount.toLocaleString("en-US")} most
          recent clicks out of {data.aggregation.totalInRange.toLocaleString("en-US")} actual clicks in this range — not complete
          data. Exact-count metrics (Today / 7 Days / 30 Days, Total Clicks) are unaffected.
        </div>
      ) : null}

      <AdminAnalyticsTabs activeTab={activeTab} searchParams={rawSearchParams} />

      <div className="flex flex-wrap items-center gap-2">
        {QUICK_RANGE_PRESETS.map((preset) => (
          <Link
            key={preset}
            href={buildAdminAnalyticsRangeHref(rawSearchParams, preset)}
            className={
              sharedFilters.range.preset === preset
                ? "rounded-full bg-brand-500 px-3 py-1 text-xs font-semibold text-white"
                : "rounded-full border border-line px-3 py-1 text-xs font-semibold text-ink-700 hover:bg-canvas"
            }
          >
            {QUICK_RANGE_LABELS[preset]}
          </Link>
        ))}
        <details className="ml-1">
          <summary className="cursor-pointer text-xs font-semibold text-ink-500">More filters ▾</summary>
          <div className="mt-2">
            <AdminAnalyticsFilterBar
              filters={sharedFilters}
              availablePlacements={data.availablePlacements}
              availableCampaigns={data.availableCampaigns}
            />
          </div>
        </details>
      </div>

      {activeTab === "overview" ? (
        <>
          <AdminAnalyticsKpiRow
            cards={[
              {
                label: "Total Clicks",
                ...totalClicksDisplay,
                secondaryText: previousPeriodTrend ?? undefined,
              },
              { label: "Unique Visitors", ...uniqueVisitorsDisplay },
              {
                label: "Top Product",
                value: data.summary.topProduct?.name ?? "—",
                secondaryText: data.summary.topProduct ? `${data.summary.topProduct.clicks.toLocaleString("en-US")} clicks` : undefined,
              },
              {
                label: "Top Marketplace",
                value: data.summary.topMarketplace?.name ?? "—",
                secondaryText: data.summary.topMarketplace ? `${data.summary.topMarketplace.clicks.toLocaleString("en-US")} clicks` : undefined,
              },
              {
                label: "Top Traffic Source",
                value: data.summary.topSource?.name ?? "—",
                secondaryText: data.summary.topSource ? `${data.summary.topSource.clicks.toLocaleString("en-US")} clicks` : undefined,
              },
            ]}
          />

          <AdminChartCard title="Click Activity" description="Total clicks and approximate unique visitors, per day, for the selected range.">
            {lineChart ? <AdminLineChart points={lineChart.points} series={lineChart.series} emptyMessage={lineChart.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <div className="grid gap-4 lg:grid-cols-2">
            <AdminChartCard title="Traffic Sources">
              {sourceDonut ? <AdminDonutChart slices={sourceDonut.slices} emptyMessage={sourceDonut.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
            </AdminChartCard>

            <AdminChartCard title="Device Mix">
              {deviceDonut ? <AdminDonutChart slices={deviceDonut.slices} emptyMessage={deviceDonut.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
            </AdminChartCard>
          </div>

          <AdminChartCard title="Clicks by Marketplace">
            {marketplaceBar ? <AdminBarChart items={marketplaceBar.items} emptyMessage={marketplaceBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <AdminChartCard title="Top Products by Clicks">
            {topProductsBar ? <AdminBarChart items={topProductsBar.items} emptyMessage={topProductsBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
            <Link href={buildAdminAnalyticsTabHref(rawSearchParams, "products")} className="mt-3 inline-block text-xs font-semibold text-brand-600 underline">
              View Products Analytics →
            </Link>
          </AdminChartCard>

          <AdminAnalyticsInsights insights={insights} />
        </>
      ) : null}

      {activeTab === "products" ? (
        <>
          <AdminChartCard title="Top Products by Clicks">
            {topProductsBar ? <AdminBarChart items={topProductsBar.items} emptyMessage={topProductsBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>
          <AdminAnalyticsProductsSection result={data.products} filters={productFilters} searchParams={rawSearchParams} />
        </>
      ) : null}

      {activeTab === "deals" ? (
        <>
          <AdminChartCard title="Top Deals by Clicks">
            {topDealsBar ? <AdminBarChart items={topDealsBar.items} emptyMessage={topDealsBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>
          <AdminAnalyticsDealsSection result={data.deals} filters={dealFilters} searchParams={rawSearchParams} />
        </>
      ) : null}

      {activeTab === "sources" ? (
        <>
          <div className="grid gap-4 lg:grid-cols-2">
            <AdminChartCard title="Traffic Source Share">
              {sourceDonut ? <AdminDonutChart slices={sourceDonut.slices} emptyMessage={sourceDonut.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
            </AdminChartCard>
            <AdminChartCard title="Device Mix">
              {deviceDonut ? <AdminDonutChart slices={deviceDonut.slices} emptyMessage={deviceDonut.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
            </AdminChartCard>
          </div>

          <AdminChartCard title="Marketplace / Retailer Clicks">
            {marketplaceBar ? <AdminBarChart items={marketplaceBar.items} emptyMessage={marketplaceBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <AdminChartCard title="Category Traffic">
            {categoryBar ? <AdminBarChart items={categoryBar.items} emptyMessage={categoryBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <AdminChartCard title="Placement / Medium">
            {placementBar ? <AdminBarChart items={placementBar.items} emptyMessage={placementBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          {data.countryBreakdown.status === "ok" && data.countryBreakdown.entries.length > 0 ? (
            <AdminChartCard title="Country">
              <AdminAnalyticsBreakdownList
                entries={data.countryBreakdown.entries.map((entry) => ({
                  label: entry.label ?? "Unattributed",
                  clicks: entry.clicks,
                  uniqueClicks: entry.uniqueClicks,
                  percentage: entry.percentage,
                }))}
                emptyMessage="No click data recorded for this range."
              />
            </AdminChartCard>
          ) : null}

          <AdminChartCard title="Daily Clicks" description={`Selected range: ${QUICK_RANGE_LABELS[sharedFilters.range.preset]}`}>
            {lineChart ? <AdminLineChart points={lineChart.points} series={lineChart.series} emptyMessage={lineChart.emptyMessage} /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <AdminAnalyticsRecentClicksSection result={data.recentClicks} filters={recentClicksFilters} searchParams={rawSearchParams} />
        </>
      ) : null}

      {activeTab === "campaigns" ? (
        <>
          <AdminChartCard title="Campaign Performance">
            {campaignBar ? <AdminBarChart items={campaignBar.items} emptyMessage={campaignBar.emptyMessage} orientation="horizontal" /> : <p className="text-sm text-ink-500">Unavailable right now.</p>}
          </AdminChartCard>

          <AdminChartCard title="By Campaign">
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
          </AdminChartCard>

          <AdminAnalyticsSocialCampaignsSection result={data.socialCampaigns} />
        </>
      ) : null}
    </div>
  );
}
