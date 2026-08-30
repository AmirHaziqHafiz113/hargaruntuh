import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminAlertFilterForm } from "@/components/admin/alerts/AdminAlertFilterForm";
import { AdminAlertTable } from "@/components/admin/alerts/AdminAlertTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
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
      <AdminPageHeader
        title="Price Alerts"
        description="Email-based price alert subscriptions — no real email is sent in this phase."
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Pending Confirmation", metric: summary ? { status: "ok", value: summary.pendingConfirmation } : { status: "error" } },
          { label: "Active", metric: summary ? { status: "ok", value: summary.active } : { status: "error" } },
          { label: "Triggered Events", metric: summary ? { status: "ok", value: summary.triggeredEvents } : { status: "error" } },
          { label: "Unsubscribed", metric: summary ? { status: "ok", value: summary.unsubscribed } : { status: "error" } },
          { label: "Pending Notifications", metric: summary ? { status: "ok", value: summary.pendingNotifications } : { status: "error" } },
        ]}
      />

      <AdminAlertFilterForm filters={filters} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Alerts are unavailable right now." />
      ) : result.alerts.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "No alerts match these filters."
              : "No price alerts created yet."
          }
          clearFiltersHref="/admin/alerts"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Showing {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} of {result.total} alerts
          </p>

          <AdminAlertTable alerts={result.alerts} />

          <AdminPagination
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
