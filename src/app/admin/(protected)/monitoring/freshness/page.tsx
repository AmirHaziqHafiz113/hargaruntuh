import type { Metadata } from "next";

import { AdminBarChart } from "@/components/admin/charts/AdminBarChart";
import { AdminChartCard } from "@/components/admin/charts/AdminChartCard";
import { AdminLineChart, type AdminLineChartPoint, type AdminLineChartSeries } from "@/components/admin/charts/AdminLineChart";
import { AdminFreshnessFilterBar } from "@/components/admin/monitoring/AdminFreshnessFilterBar";
import { AdminFreshnessListingsTable } from "@/components/admin/monitoring/AdminFreshnessListingsTable";
import { AdminProductFreshnessSummaryList } from "@/components/admin/monitoring/AdminProductFreshnessSummaryList";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { toBarChartData } from "@/lib/admin/analytics/chart-dtos";
import { parseAdminFreshnessFilters } from "@/lib/admin/monitoring/freshness-filters";
import { formatFreshnessAge, summarizeProductFreshness } from "@/lib/admin/monitoring/freshness-rules";
import { COST_VS_ROUTINE_CHECK_EXPLANATIONS } from "@/lib/admin/monitoring/freshness-explanations";
import { formatEstimatedCostUsd, getAdminProductFreshnessPageData } from "@/lib/admin/monitoring/freshness-queries";
import type { UsagePeriodTotals } from "@/lib/admin/monitoring/freshness-types";

export const metadata: Metadata = {
  title: "Admin — Product Freshness",
  robots: { index: false, follow: false },
};

function metricLine(metric: { status: string; value?: number }): string {
  return metric.status === "ok" ? (metric.value ?? 0).toLocaleString("en-US") : "—";
}

/**
 * Task Part E section 8: six DISTINCT figures, never combined into one
 * misleading number. "Retailer Fetches" and "DeepSeek/Tavily calls" need
 * the durable usage ledger (0028); "Retailer Targets Checked" and
 * "Listings Observed" are always real (existing columns), so they render
 * even when the ledger itself is unavailable.
 */
function costMetricsRow(title: string, totals: UsagePeriodTotals, usageLedgerUnavailable: boolean) {
  return (
    <AdminCard title={title}>
      <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div>
          <dt className="text-xs text-ink-500">Retailer Fetches</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">{usageLedgerUnavailable ? "—" : metricLine(totals.retailerFetches)}</dd>
          {usageLedgerUnavailable ? <p className="text-[11px] text-ink-400">Usage ledger not enabled</p> : null}
        </div>
        <div>
          <dt className="text-xs text-ink-500">Retailer Targets Checked</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">{metricLine(totals.retailerTargetsChecked)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Listings Observed</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">{metricLine(totals.listingsObserved)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">DeepSeek Calls</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">{usageLedgerUnavailable ? "—" : metricLine(totals.deepseekCalls)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Tavily Searches</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">{usageLedgerUnavailable ? "—" : metricLine(totals.tavilySearches)}</dd>
        </div>
        <div>
          <dt className="text-xs text-ink-500">Estimated API Cost</dt>
          <dd className="font-semibold text-ink-900 tabular-nums">
            {!usageLedgerUnavailable && totals.estimatedCostUsd.status === "ok" ? formatEstimatedCostUsd(totals.estimatedCostUsd.value) : "Cost unavailable"}
          </dd>
        </div>
      </dl>
    </AdminCard>
  );
}

/**
 * Admin → Monitoring → Product Freshness (task Part D). Read-only
 * observability — never writes to listings/discovered_pages/watcher state.
 * Protection + `dynamic = "force-dynamic"` inherited from the (protected)
 * route group's layout.
 */
export default async function AdminProductFreshnessPage(props: PageProps<"/admin/monitoring/freshness">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminFreshnessFilters(rawSearchParams);

  const data = await getAdminProductFreshnessPageData(filters);
  const usageUnavailable = data.usage.availability !== "ok";

  const productNames: Record<string, string> = {};

  if (data.listings.status === "ok") {
    for (const row of data.listings.rows) {
      productNames[row.productId] = row.productName;
    }
  }

  const productSummaries =
    data.listings.status === "ok"
      ? summarizeProductFreshness(
          data.listings.rows.map((row) => ({
            listingId: row.listingId,
            productId: row.productId,
            marketplaceName: row.marketplaceName,
            status: row.status,
            ageMs: row.ageMs,
          }))
        )
      : [];

  const usageSeries: AdminLineChartSeries[] = [
    { key: "deepseekCalls", label: "DeepSeek", color: "#2563eb" },
    { key: "tavilyCalls", label: "Tavily", color: "#d97706", dashed: true },
    { key: "retailerFetches", label: "Retailer Fetches", color: "#16a34a", dashed: true },
  ];
  const usagePoints: AdminLineChartPoint[] = data.usage.dailySeries.map((day) => ({
    x: day.date.slice(5),
    key: day.date,
    values: { deepseekCalls: day.deepseekCalls, tavilyCalls: day.tavilyCalls, retailerFetches: day.retailerFetches },
  }));

  const deepSeekOperationBar = toBarChartData(
    data.usage.deepSeekByOperation.map((entry) => ({ id: entry.operation, label: entry.operation, value: entry.calls })),
    "calls",
    "No DeepSeek usage recorded yet."
  );

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Product Freshness"
        description="Is every listing actually being rechecked, and roughly what is that costing? Observability only — nothing here changes watcher/scheduler behavior."
      />

      {data.alerts.length > 0 ? (
        <AdminCard title="Attention Required">
          <ul className="space-y-1 text-sm text-warn-800">
            {data.alerts.map((alert) => (
              <li key={alert} className="flex gap-2">
                <span aria-hidden>⚠</span> {alert}
              </li>
            ))}
          </ul>
        </AdminCard>
      ) : null}

      <MetricCardGroup
        title="Listing Freshness"
        metrics={[
          { label: "Fresh Listings", metric: data.kpis.fresh },
          { label: "Stale Listings", metric: data.kpis.stale },
          { label: "Very Stale Listings", metric: data.kpis.veryStale },
          { label: "Never Checked", metric: data.kpis.neverChecked },
          { label: "Listings Observed Today", metric: data.kpis.listingsObservedToday },
        ]}
      />

      <MetricCardGroup
        title="Today's Service Activity"
        metrics={[
          { label: "DeepSeek Calls Today", metric: usageUnavailable ? { status: "error" } : data.usage.today.deepseekCalls },
          { label: "Tavily Searches Today", metric: usageUnavailable ? { status: "error" } : data.usage.today.tavilySearches },
          { label: "Retailer Fetches Today", metric: usageUnavailable ? { status: "error" } : data.usage.today.retailerFetches },
          { label: "Retailer Targets Checked Today", metric: data.usage.today.retailerTargetsChecked },
        ]}
      />

      <AdminCard title="Apify Budget (this month, UTC)">
        {data.apify.status === "ok" ? (
          <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
            <div>
              <dt className="text-xs text-ink-500">Apify Calls This Month</dt>
              <dd className="font-semibold text-ink-900 tabular-nums">{data.apify.callsThisMonth.toLocaleString("en-US")}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Estimated Spend</dt>
              <dd className="font-semibold text-ink-900 tabular-nums">{formatEstimatedCostUsd(data.apify.spentUsd)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Monthly Budget</dt>
              <dd className="font-semibold text-ink-900 tabular-nums">{formatEstimatedCostUsd(data.apify.budgetUsd)}</dd>
            </div>
            <div>
              <dt className="text-xs text-ink-500">Remaining</dt>
              <dd className={`font-semibold tabular-nums ${data.apify.blocked ? "text-warn-600" : "text-ink-900"}`}>
                {formatEstimatedCostUsd(data.apify.remainingUsd)}
                {data.apify.blocked ? " — next run would exceed the budget; Apify calls are blocked" : ""}
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-sm text-ink-500">
            Apify budget unavailable — the usage ledger can&apos;t be read or the budget settings are invalid. Paid Apify requests are blocked (fail closed) until
            this is fixed.
          </p>
        )}
        <p className="mt-3 text-xs text-ink-500">
          Spend is <strong>estimated</strong> from the configured per-run cost: Apify&apos;s synchronous endpoint returns no billed amount. A request that may have
          started a run (timeout, network drop, 5xx) is counted until proven otherwise.
        </p>
      </AdminCard>

      <AdminFreshnessFilterBar filters={filters} availableMarketplaces={data.availableMarketplaces} />

      <AdminProductFreshnessSummaryList summaries={productSummaries} productNames={productNames} />

      <AdminFreshnessListingsTable result={data.listings} searchParams={rawSearchParams} />

      <AdminCard title="Scaling Health">
        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs text-ink-500">Oldest Unchecked Retailer Target</dt>
            <dd className="text-ink-900">
              {data.scalingHealth.oldestUncheckedRetailerTarget
                ? `${data.scalingHealth.oldestUncheckedRetailerTarget.sourceName} — ${formatFreshnessAge(data.scalingHealth.oldestUncheckedRetailerTarget.ageMs)}`
                : "None — every discovered page has been checked at least once."}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-500">Median Listing Freshness (this page)</dt>
            <dd className="text-ink-900 tabular-nums">{formatFreshnessAge(data.scalingHealth.medianListingFreshnessAgeMs)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-500">Retailers With Stale Targets (&gt;72h or never)</dt>
            <dd className="text-ink-900 tabular-nums">{metricLine(data.scalingHealth.retailersWithStaleTargets)}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-500">Watch Targets Checked Today</dt>
            <dd className="text-ink-900 tabular-nums">{metricLine(data.scalingHealth.watchTargetsCheckedToday)}</dd>
          </div>
        </dl>
      </AdminCard>

      <div className="space-y-4">
        <h2 className="text-sm font-semibold text-ink-900">Cost Dashboard</h2>
        <p className="text-xs text-ink-500">
          <strong>DeepSeek</strong> cost is estimated from the actual input/output token counts DeepSeek&apos;s own API
          response reports for every call. <strong>Tavily</strong> cost is estimated from recorded searches using the
          configured per-search credit assumption (every current request uses <code>search_depth=&quot;basic&quot;</code>,
          which Tavily&apos;s published pricing bills at exactly 1 credit — see
          src/config/external-service-pricing.ts). Both are labelled <strong>Estimated API Cost</strong>, never an
          actual invoice. USD only: no FX rate is configured in this codebase.
        </p>
        <div className="grid gap-4 lg:grid-cols-3">
          {costMetricsRow("Today", data.usage.today, usageUnavailable)}
          {costMetricsRow("Last 7 Days", data.usage.last7Days, usageUnavailable)}
          {costMetricsRow("Last 30 Days", data.usage.last30Days, usageUnavailable)}
        </div>
      </div>

      <AdminChartCard title="API Usage by Day" description="DeepSeek calls, Tavily searches, and actual retailer fetch attempts, last 30 days — each a real, individually-logged event.">
        {usageUnavailable ? (
          <p className="text-sm text-ink-500">Usage history unavailable — durable tracking is not enabled in this environment yet.</p>
        ) : (
          <AdminLineChart points={usagePoints} series={usageSeries} emptyMessage="No usage recorded yet." />
        )}
      </AdminChartCard>

      <AdminChartCard title="DeepSeek Usage by Operation" description="Answers: why did DeepSeek get called?">
        {usageUnavailable ? (
          <p className="text-sm text-ink-500">Usage history unavailable — durable tracking is not enabled in this environment yet.</p>
        ) : (
          <AdminBarChart items={deepSeekOperationBar.items} emptyMessage={deepSeekOperationBar.emptyMessage} orientation="horizontal" />
        )}
      </AdminChartCard>

      <AdminCard title="Why usage should normally stay low">
        <ul className="space-y-1.5 text-sm text-ink-700">
          {COST_VS_ROUTINE_CHECK_EXPLANATIONS.map((explanation) => (
            <li key={explanation} className="flex gap-2">
              <span aria-hidden className="text-brand-500">•</span> {explanation}
            </li>
          ))}
        </ul>
      </AdminCard>
    </div>
  );
}
