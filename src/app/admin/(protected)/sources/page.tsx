import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminSourcesTable } from "@/components/admin/imports/AdminSourcesTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { requireAdmin } from "@/lib/auth/admin";
import { getAdminSourceMetrics, getAdminSources } from "@/lib/admin/imports/sources";

export const metadata: Metadata = {
  title: "Admin Sources",
  robots: { index: false, follow: false },
};

/**
 * Mostly read-only operational view — no source create/edit, and
 * `data_sources.configuration` is never selected or rendered (see
 * AdminSourcesTable's doc comment). The one mutable surface is schedule
 * enable/change-interval/disable, restricted to `super_admin`
 * (src/lib/admin/imports/schedule-actions.ts). Protection and
 * `dynamic = "force-dynamic"` are inherited from the (protected) route
 * group's layout; requireAdmin() is called again here purely to read the
 * signed-in admin's ROLE — cheap, since getCurrentAdmin() is wrapped in
 * React.cache() (src/lib/auth/admin.ts), so this shares the layout's own
 * lookup rather than issuing a second one.
 */
export default async function AdminSourcesPage() {
  const admin = await requireAdmin();
  const [metrics, result] = await Promise.all([getAdminSourceMetrics(), getAdminSources()]);

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Sources" description="Health and a short history for every tracked ingestion source." />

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
        <AdminSourcesTable sources={result.sources} isSuperAdmin={admin.role === "super_admin"} />
      )}
    </div>
  );
}
