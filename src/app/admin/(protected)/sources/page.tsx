import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminSourcesTable } from "@/components/admin/imports/AdminSourcesTable";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { getAdminSourceMetrics, getAdminSources } from "@/lib/admin/imports/sources";

export const metadata: Metadata = {
  title: "Admin Sources",
  robots: { index: false, follow: false },
};

/**
 * Read-only operational view — no create/edit/enable-disable controls, and
 * `data_sources.configuration` is never selected or rendered (see
 * AdminSourcesTable's doc comment). Protection and `dynamic = "force-dynamic"`
 * are inherited from the (protected) route group's layout.
 */
export default async function AdminSourcesPage() {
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
        <AdminSourcesTable sources={result.sources} />
      )}
    </div>
  );
}
