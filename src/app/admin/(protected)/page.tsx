import type { Metadata } from "next";
import Link from "next/link";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { RecentDealActivityTable } from "@/components/admin/RecentDealActivityTable";
import { RecentImportRunsTable } from "@/components/admin/RecentImportRunsTable";
import { SystemStatusPanel } from "@/components/admin/SystemStatusPanel";
import { getAdminDashboardOverview } from "@/lib/admin/dashboard";

export const metadata: Metadata = {
  title: "Admin Overview",
  robots: { index: false, follow: false },
};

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
      <div>
        <h1 className="text-xl font-bold text-ink-900">Gambaran Keseluruhan</h1>
        <p className="mt-1 text-sm text-ink-500">
          Data terus dari pangkalan data Cheapskit — muat semula halaman untuk kemas kini terkini.
        </p>
      </div>

      <SystemStatusPanel
        status={overview.systemStatus}
        recentImportRuns={overview.recentImportRuns}
      />

      <MetricCardGroup
        title="Katalog"
        metrics={[
          { label: "Produk", metric: overview.catalog.totalProducts },
          { label: "Penyenaraian Aktif", metric: overview.catalog.activeListings },
          { label: "Peniaga", metric: overview.catalog.merchants },
          { label: "Marketplace Aktif", metric: overview.catalog.marketplaces },
          { label: "Sumber Data Aktif", metric: overview.imports.activeSources },
        ]}
      />

      <MetricCardGroup
        title="Deal"
        metrics={[
          { label: "Aktif", metric: overview.deals.active },
          { label: "Calon", metric: overview.deals.candidates },
          { label: "Tamat Tempoh", metric: overview.deals.expired },
        ]}
      />

      <MetricCardGroup
        title="24 Jam Lepas"
        metrics={[
          { label: "Larian Import", metric: overview.imports.runsLast24h },
          { label: "Import Gagal", metric: overview.imports.failedRunsLast24h },
          { label: "Ralat Import", metric: overview.imports.errorsLast24h },
        ]}
      />

      <MetricCardGroup
        title="Penjadualan"
        metrics={[
          { label: "Sumber Berjadual Aktif", metric: overview.imports.scheduledSourcesEnabled },
          { label: "Sumber Tertunggak", metric: overview.imports.sourcesOverdue },
        ]}
      />

      <MetricCardGroup
        title="Trafik Affiliate"
        metrics={[
          { label: "Klik Hari Ini (MYT)", metric: overview.clicks.today },
          { label: "Klik 7 Hari Lepas", metric: overview.clicks.last7Days },
        ]}
      />

      <Link
        href="/admin/analytics"
        className="block rounded-xl border border-line bg-surface p-4 text-sm font-semibold text-brand-600 hover:border-brand-300 hover:text-brand-700"
      >
        Lihat Analitik Penuh (produk teratas, deal teratas, trend klik, klik terkini) →
      </Link>

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">Larian Import Terkini</h2>
        <RecentImportRunsTable result={overview.recentImportRuns} />
      </div>

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">Aktiviti Deal Terkini</h2>
        <RecentDealActivityTable result={overview.recentDealActivity} />
      </div>
    </div>
  );
}
