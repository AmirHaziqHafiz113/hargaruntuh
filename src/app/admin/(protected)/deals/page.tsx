import type { Metadata } from "next";

import { AdminDealFilterForm } from "@/components/admin/deals/AdminDealFilterForm";
import { AdminDealsTable } from "@/components/admin/deals/AdminDealsTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { parseAdminDealFilters } from "@/lib/admin/deals/filters";
import { getAdminDealsPage } from "@/lib/admin/deals/queries";
import { DEFAULT_ADMIN_DEAL_STATUS_FILTER } from "@/lib/admin/deals/types";

export const metadata: Metadata = {
  title: "Admin Deals",
  robots: { index: false, follow: false },
};

/**
 * Protection is already enforced by the (protected) route group's layout
 * (requireAdmin()); every mutation triggered from this page independently
 * re-checks authorization too — see src/lib/admin/deals/actions.ts.
 *
 * No explicit `revalidate`/`dynamic` export: reading `searchParams` already
 * opts this page into per-request dynamic rendering, same reasoning as
 * /deals, /search and /products.
 */
export default async function AdminDealsPage(props: PageProps<"/admin/deals">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminDealFilters(rawSearchParams);
  const result = await getAdminDealsPage(filters);

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.status !== DEFAULT_ADMIN_DEAL_STATUS_FILTER ||
    filters.management !== "all" ||
    filters.marketplaceSlug !== undefined ||
    filters.minScore !== undefined;

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Deals Worth Publishing"
        description="Active, AI-verified deals only. Choose “All Statuses” below to see candidates, watched, rejected, and expired deals too."
      />

      <AdminDealFilterForm filters={filters} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Deals are unavailable right now." />
      ) : result.deals.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "No deals match these filters."
              : "No active deals right now. Cheapskit will surface them automatically once found."
          }
          clearFiltersHref="/admin/deals"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Showing {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} of {result.total} deals
          </p>

          <AdminDealsTable deals={result.deals} />

          <AdminPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/deals"
          />
        </>
      )}
    </div>
  );
}
