import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AddRetailerButton } from "@/components/admin/imports/AddRetailerButton";
import { AdminSourcesTable } from "@/components/admin/imports/AdminSourcesTable";
import { AdminWebsiteRetailersTable } from "@/components/admin/imports/AdminWebsiteRetailersTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";
import { getAdminSourceMetrics, getAdminSources } from "@/lib/admin/imports/sources";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

export const metadata: Metadata = {
  title: "Admin Sources",
  robots: { index: false, follow: false },
};

/**
 * Mostly read-only operational view. `data_sources.configuration` is never
 * selected or rendered in bulk (see AdminSourcesTable's doc comment) — the
 * one narrow exception is a `web-crawl` source's `rootUrl`, which is not a
 * credential and is exactly what the task's UI spec asks this page to show.
 * Mutable surfaces: schedule enable/change-interval/disable, restricted to
 * `super_admin` (src/lib/admin/imports/schedule-actions.ts), and "Add
 * Retailer" (any admin; src/lib/admin/retailers/actions.ts), which creates
 * a `marketplaces` row and an inert `web-crawl` `data_sources` row, then
 * automatically kicks off scanRetailerForDeals (Step 0 Part 2). Protection
 * and `dynamic = "force-dynamic"` are inherited from the (protected) route
 * group's layout; requireAdmin() is called again here purely to read the
 * signed-in admin's ROLE — cheap, since getCurrentAdmin() is wrapped in
 * React.cache() (src/lib/auth/admin.ts), so this shares the layout's own
 * lookup rather than issuing a second one.
 *
 * -----------------------------------------------------------------------------
 * Step 0 Part 5/11 — two tables, deliberately split
 * -----------------------------------------------------------------------------
 * Website (web-crawl) retailers get the NORMAL, compact
 * AdminWebsiteRetailersTable (Retailer / Status / Deal Pages / Last Checked
 * / Scan Now-Manage-Delete) — the one surface Step 0's "Add Retailer and
 * Cheapskit handles everything" journey needs. Every other source type
 * (Shopee, feed, api, local-fixture) keeps the EXISTING AdminSourcesTable
 * unchanged, including its scheduler interval/next-run/last-claimed
 * columns — those remain load-bearing for those source types and are
 * explicitly NOT removed (Part 11's own "do not affect other source type
 * behavior" instruction).
 */
export default async function AdminSourcesPage() {
  const admin = await requireAdmin();
  const [metrics, result] = await Promise.all([getAdminSourceMetrics(), getAdminSources()]);

  const websiteRetailers = result.status === "ok" ? result.sources.filter((source) => source.sourceType === WEB_CRAWL_SOURCE_TYPE) : [];
  const otherSources = result.status === "ok" ? result.sources.filter((source) => source.sourceType !== WEB_CRAWL_SOURCE_TYPE) : [];

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Sources"
        description="Add a retailer and Cheapskit automatically discovers, verifies, and monitors its deal pages."
        actions={<AddRetailerButton />}
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Total Sources", metric: metrics.totalSources },
          { label: "Active", metric: metrics.activeSources },
          { label: "Needs Attention", metric: metrics.sourcesNeedingAttention },
          { label: "Never Run", metric: metrics.sourcesNeverRun },
        ]}
      />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Sources are unavailable right now." />
      ) : result.sources.length === 0 ? (
        <AdminEmptyState tone="empty" message="No data sources recorded yet." />
      ) : (
        <>
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-ink-900">Website Retailers</h2>
            {websiteRetailers.length === 0 ? (
              <AdminEmptyState tone="empty" message="No retailers added yet — click Add Retailer to get started." />
            ) : (
              <AdminWebsiteRetailersTable sources={websiteRetailers} />
            )}
          </section>

          {otherSources.length > 0 ? (
            <section className="space-y-2">
              <h2 className="text-sm font-semibold text-ink-900">Other Sources</h2>
              <AdminSourcesTable sources={otherSources} isSuperAdmin={admin.role === "super_admin"} />
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
