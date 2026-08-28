import type { Metadata } from "next";

import { AdminAnalyticsBreakdownList } from "@/components/admin/analytics/AdminAnalyticsBreakdownList";
import { AdminAnalyticsDealsSection } from "@/components/admin/analytics/AdminAnalyticsDealsSection";
import { AdminAnalyticsFilterBar } from "@/components/admin/analytics/AdminAnalyticsFilterBar";
import { AdminAnalyticsProductsSection } from "@/components/admin/analytics/AdminAnalyticsProductsSection";
import { AdminAnalyticsRecentClicksSection } from "@/components/admin/analytics/AdminAnalyticsRecentClicksSection";
import { AdminAnalyticsTrendChart } from "@/components/admin/analytics/AdminAnalyticsTrendChart";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { granularityForPreset } from "@/lib/admin/analytics/date-range";
import {
  parseAdminAnalyticsDealFilters,
  parseAdminAnalyticsProductFilters,
  parseAdminAnalyticsRecentClicksFilters,
  parseAdminAnalyticsSharedFilters,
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

  const data = await getAdminAnalyticsPageData(sharedFilters, productFilters, dealFilters, recentClicksFilters);

  const trendGranularity = granularityForPreset(sharedFilters.range.preset);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Analitik</h1>
        <p className="mt-1 text-sm text-ink-500">
          Klik affiliate keluar melalui /go/[listingId] — bukan jualan atau komisen. Cheapskit belum menerima data
          penukaran (conversion) daripada marketplace.
        </p>
      </div>

      {data.aggregation.status === "ok" && data.aggregation.truncated ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          Trend, Produk Teratas, Deal Teratas dan pecahan Marketplace/Placement/Kempen adalah berdasarkan{" "}
          {data.aggregation.analyzedCount.toLocaleString("ms-MY")} klik terkini sahaja daripada{" "}
          {data.aggregation.totalInRange.toLocaleString("ms-MY")} klik sebenar dalam julat ini — bukan data lengkap.
          Metrik kiraan tepat (Hari Ini / 7 Hari / 30 Hari) tidak terjejas.
        </div>
      ) : null}

      <MetricCardGroup
        title="Ringkasan Klik"
        metrics={[
          { label: "Hari Ini (MYT)", metric: data.summary.clicksToday },
          { label: "7 Hari Lepas", metric: data.summary.clicksLast7Days },
          { label: "30 Hari Lepas", metric: data.summary.clicksLast30Days },
          {
            label: "Listing Unik (julat dipilih)",
            metric: data.summary.uniqueClickedListings,
          },
          {
            label: "Produk Unik (julat dipilih)",
            metric: data.summary.uniqueClickedProducts,
          },
        ]}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-ink-500">Marketplace Teratas (julat dipilih)</p>
          <p className="mt-1 text-lg font-bold text-ink-900">
            {data.summary.topMarketplace ? data.summary.topMarketplace.name : "—"}
          </p>
          {data.summary.topMarketplace ? (
            <p className="text-xs text-ink-500 tabular-nums">{data.summary.topMarketplace.clicks} klik</p>
          ) : null}
        </div>
        <div className="rounded-xl border border-line bg-surface p-4">
          <p className="text-xs text-ink-500">Produk Teratas (julat dipilih)</p>
          <p className="mt-1 truncate text-lg font-bold text-ink-900">
            {data.summary.topProduct ? data.summary.topProduct.name : "—"}
          </p>
          {data.summary.topProduct ? (
            <p className="text-xs text-ink-500 tabular-nums">{data.summary.topProduct.clicks} klik</p>
          ) : null}
        </div>
      </div>

      <AdminAnalyticsFilterBar
        filters={sharedFilters}
        availablePlacements={data.availablePlacements}
        availableCampaigns={data.availableCampaigns}
      />

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">Trend Klik</h2>
        {data.trend.status === "ok" ? (
          <AdminAnalyticsTrendChart buckets={data.trend.buckets} granularity={trendGranularity} />
        ) : (
          <p className="text-sm text-ink-500">Trend tidak tersedia buat masa ini.</p>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink-900">Mengikut Marketplace</h2>
          {data.marketplaceBreakdown.status === "ok" ? (
            <AdminAnalyticsBreakdownList
              entries={data.marketplaceBreakdown.entries.map((entry) => ({
                label: entry.marketplaceName,
                clicks: entry.clicks,
                percentage: entry.percentage,
              }))}
              emptyMessage="Tiada klik direkodkan untuk julat ini."
            />
          ) : (
            <p className="text-sm text-ink-500">Tidak tersedia buat masa ini.</p>
          )}
        </div>

        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink-900">Mengikut Placement</h2>
          {data.placementBreakdown.status === "ok" ? (
            <AdminAnalyticsBreakdownList
              entries={data.placementBreakdown.entries.map((entry) => ({
                label: entry.label ?? "Tidak Diatribusi",
                clicks: entry.clicks,
                percentage: entry.percentage,
              }))}
              emptyMessage="Tiada klik direkodkan untuk julat ini."
            />
          ) : (
            <p className="text-sm text-ink-500">Tidak tersedia buat masa ini.</p>
          )}
        </div>

        <div className="rounded-xl border border-line bg-surface p-4">
          <h2 className="mb-3 text-sm font-semibold text-ink-900">Mengikut Kempen</h2>
          {data.campaignBreakdown.status === "ok" ? (
            <AdminAnalyticsBreakdownList
              entries={data.campaignBreakdown.entries.map((entry) => ({
                label: entry.label ?? "Tidak Diatribusi",
                clicks: entry.clicks,
                percentage: entry.percentage,
              }))}
              emptyMessage="Tiada klik direkodkan untuk julat ini."
            />
          ) : (
            <p className="text-sm text-ink-500">Tidak tersedia buat masa ini.</p>
          )}
        </div>
      </div>

      <AdminAnalyticsProductsSection result={data.products} filters={productFilters} searchParams={rawSearchParams} />

      <AdminAnalyticsDealsSection result={data.deals} filters={dealFilters} searchParams={rawSearchParams} />

      <AdminAnalyticsRecentClicksSection
        result={data.recentClicks}
        filters={recentClicksFilters}
        searchParams={rawSearchParams}
      />
    </div>
  );
}
