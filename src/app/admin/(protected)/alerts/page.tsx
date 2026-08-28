import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminAlertFilterForm } from "@/components/admin/alerts/AdminAlertFilterForm";
import { AdminAlertTable } from "@/components/admin/alerts/AdminAlertTable";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { parseAdminAlertFilters } from "@/lib/admin/alerts/filters";
import { getAdminAlertSummary, getAdminAlertsPage } from "@/lib/admin/alerts/queries";

export const metadata: Metadata = {
  title: "Admin Price Alerts",
  robots: { index: false, follow: false },
};

/**
 * Operational visibility for the price-alert foundation. Read-only display +
 * the moderation actions in src/lib/admin/alerts/actions.ts — this page
 * never sends a real email and never confirms a visitor's alert on their
 * behalf. Protection is inherited from the (protected) route group's
 * layout; every action independently re-checks authorization too.
 */
export default async function AdminAlertsPage(props: PageProps<"/admin/alerts">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminAlertFilters(rawSearchParams);

  const [summaryResult, result] = await Promise.all([getAdminAlertSummary(), getAdminAlertsPage(filters)]);

  const summary = summaryResult.status === "ok" ? summaryResult.summary : null;

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.status !== "all" ||
    filters.triggerMode !== "all" ||
    filters.marketplaceSlug !== undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Makluman Harga</h1>
        <p className="mt-1 text-sm text-ink-500">
          Langganan makluman harga berasaskan e-mel — tiada e-mel sebenar dihantar dalam fasa ini.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          { label: "Menunggu Pengesahan", metric: summary ? { status: "ok", value: summary.pendingConfirmation } : { status: "error" } },
          { label: "Aktif", metric: summary ? { status: "ok", value: summary.active } : { status: "error" } },
          { label: "Peristiwa Dicetuskan", metric: summary ? { status: "ok", value: summary.triggeredEvents } : { status: "error" } },
          { label: "Berhenti Langgan", metric: summary ? { status: "ok", value: summary.unsubscribed } : { status: "error" } },
          { label: "Notifikasi Belum Dihantar", metric: summary ? { status: "ok", value: summary.pendingNotifications } : { status: "error" } },
        ]}
      />

      <AdminAlertFilterForm filters={filters} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.alerts.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada makluman yang sepadan dengan filter ini."
              : "Belum ada makluman harga dicipta."
          }
          clearFiltersHref="/admin/alerts"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total} makluman
          </p>

          <AdminAlertTable alerts={result.alerts} />

          <DealPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/alerts"
          />
        </>
      )}
    </div>
  );
}
