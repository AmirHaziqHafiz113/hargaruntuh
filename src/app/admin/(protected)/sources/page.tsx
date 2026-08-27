import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminSourcesTable } from "@/components/admin/imports/AdminSourcesTable";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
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
      <div>
        <h1 className="text-xl font-bold text-ink-900">Sumber Data</h1>
        <p className="mt-1 text-sm text-ink-500">
          Kesihatan dan sejarah ringkas setiap sumber ingestion yang dijejak.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          { label: "Jumlah Sumber", metric: metrics.totalSources },
          { label: "Aktif", metric: metrics.activeSources },
          { label: "Perlu Perhatian", metric: metrics.sourcesNeedingAttention },
          { label: "Belum Pernah Dijalankan", metric: metrics.sourcesNeverRun },
        ]}
      />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.sources.length === 0 ? (
        <DealsStateMessage tone="empty" message="Belum ada sumber data direkodkan." />
      ) : (
        <AdminSourcesTable sources={result.sources} isSuperAdmin={admin.role === "super_admin"} />
      )}
    </div>
  );
}
