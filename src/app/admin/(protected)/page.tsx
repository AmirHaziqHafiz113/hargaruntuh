import type { Metadata } from "next";
import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { RecentDealActivityTable } from "@/components/admin/RecentDealActivityTable";
import { RecentImportRunsTable } from "@/components/admin/RecentImportRunsTable";
import { SystemStatusPanel } from "@/components/admin/SystemStatusPanel";
import { getAdminDashboardOverview } from "@/lib/admin/dashboard";

export const metadata: Metadata = {
  title: "Admin Overview",
  robots: { index: false, follow: false },
};

const QUICK_LINKS = [
  { href: "/admin/deals", label: "Review Deals" },
  { href: "/admin/imports", label: "Check Imports" },
  { href: "/admin/social", label: "Social Queue" },
  { href: "/admin/operations", label: "Operational Health" },
];

/**
 * The first real operations dashboard — read-only. Authorization is already
 * enforced by the (protected) route group's layout, which is also where the
 * signed-in admin's identity is shown; this page only needs the dashboard
 * data itself, not the identity again.
 */
export default async function AdminOverviewPage() {
  const overview = await getAdminDashboardOverview();

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Overview"
        description="Live data straight from the Cheapskit database — reload the page for the latest figures."
      />

      <div className="flex flex-wrap gap-2">
        {QUICK_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
          >
            {link.label}
          </Link>
        ))}
      </div>

      <SystemStatusPanel
        status={overview.systemStatus}
        recentImportRuns={overview.recentImportRuns}
      />

      <MetricCardGroup
        title="Catalog"
        metrics={[
          { label: "Products", metric: overview.catalog.totalProducts },
          { label: "Active Listings", metric: overview.catalog.activeListings },
          { label: "Merchants", metric: overview.catalog.merchants },
          { label: "Active Marketplaces", metric: overview.catalog.marketplaces },
          { label: "Active Sources", metric: overview.imports.activeSources },
        ]}
      />

      <MetricCardGroup
        title="Deals"
        metrics={[
          { label: "Active", metric: overview.deals.active },
          { label: "Candidates", metric: overview.deals.candidates },
          { label: "Expired", metric: overview.deals.expired },
        ]}
      />

      <MetricCardGroup
        title="Last 24 Hours"
        metrics={[
          { label: "Import Runs", metric: overview.imports.runsLast24h },
          { label: "Failed Imports", metric: overview.imports.failedRunsLast24h },
          { label: "Import Errors", metric: overview.imports.errorsLast24h },
        ]}
      />

      <MetricCardGroup
        title="Scheduling"
        metrics={[
          { label: "Active Scheduled Sources", metric: overview.imports.scheduledSourcesEnabled },
          { label: "Overdue Sources", metric: overview.imports.sourcesOverdue },
        ]}
      />

      <MetricCardGroup
        title="Affiliate Traffic"
        metrics={[
          { label: "Clicks Today (MYT)", metric: overview.clicks.today },
          { label: "Clicks Last 7 Days", metric: overview.clicks.last7Days },
        ]}
      />

      <Link
        href="/admin/analytics"
        className="block rounded-xl border border-line bg-surface p-4 text-sm font-semibold text-brand-600 hover:border-brand-300 hover:text-brand-700"
      >
        View Full Analytics (top products, top deals, click trends, recent clicks) →
      </Link>

      <AdminCard title="Recent Import Runs">
        <RecentImportRunsTable result={overview.recentImportRuns} />
      </AdminCard>

      <AdminCard title="Recent Deal Activity">
        <RecentDealActivityTable result={overview.recentDealActivity} />
      </AdminCard>
    </div>
  );
}
