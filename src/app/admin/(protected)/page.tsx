import type { Metadata } from "next";
import Link from "next/link";

import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AttentionRequiredPanel } from "@/components/admin/AttentionRequiredPanel";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { RecentActivityFeed } from "@/components/admin/RecentActivityFeed";
import { SystemStatusPanel } from "@/components/admin/SystemStatusPanel";
import { buildRecentActivityFeed, deriveAttentionItems, getAdminDashboardOverview } from "@/lib/admin/dashboard";

export const metadata: Metadata = {
  title: "Admin Overview",
  robots: { index: false, follow: false },
};

/**
 * Admin IA cleanup, section 5B: replaces the old link-row-plus-inline-tables
 * bottom of the page with four explicit "View all X →" links — one per
 * area whose FULL detail now lives only at its own page, not duplicated
 * here.
 */
const VIEW_ALL_LINKS = [
  { href: "/admin/imports", label: "View all imports" },
  { href: "/admin/operations", label: "View operations" },
  { href: "/admin/analytics", label: "View analytics" },
  { href: "/admin/deals", label: "Review deals" },
];

/**
 * A compact executive overview — Admin IA cleanup, section 5B. Deliberately
 * does NOT render a full import-history or deal-activity table inline
 * anymore (that's what the old dashboard did, and the task explicitly asks
 * to stop): top KPI cards, system health, an Attention Required block (only
 * when something actually needs it), a short ~5-item merged recent-activity
 * feed, then "View all →" links out to each area's own full page. Read-only
 * — authorization is already enforced by the (protected) route group's
 * layout.
 */
export default async function AdminOverviewPage() {
  const overview = await getAdminDashboardOverview();
  const attentionItems = deriveAttentionItems(overview.systemStatus, overview.imports);
  const recentActivity = buildRecentActivityFeed(overview.recentImportRuns, overview.recentDealActivity);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Overview"
        description="Live data straight from the Cheapskit database — reload the page for the latest figures."
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Active Deals", metric: overview.deals.active },
          { label: "Active Products", metric: overview.catalog.activeProducts },
          { label: "Active Sources", metric: overview.imports.activeSources },
          { label: "Clicks Today", metric: overview.clicks.today },
          { label: "Clicks Last 7 Days", metric: overview.clicks.last7Days },
        ]}
      />

      <SystemStatusPanel
        status={overview.systemStatus}
        recentImportRuns={overview.recentImportRuns}
      />

      <AttentionRequiredPanel items={attentionItems} />

      <AdminCard title="Recent Activity">
        <RecentActivityFeed events={recentActivity} />
      </AdminCard>

      <div className="flex flex-wrap gap-2">
        {VIEW_ALL_LINKS.map((link) => (
          <Link
            key={link.href}
            href={link.href}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-line bg-surface px-3 text-sm font-semibold text-brand-600 hover:border-brand-300 hover:text-brand-700"
          >
            {link.label} →
          </Link>
        ))}
      </div>
    </div>
  );
}
