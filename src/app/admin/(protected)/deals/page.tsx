import type { Metadata } from "next";

import { AdminDealFilterForm } from "@/components/admin/deals/AdminDealFilterForm";
import { AdminDealsTable } from "@/components/admin/deals/AdminDealsTable";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { parseAdminDealFilters } from "@/lib/admin/deals/filters";
import { getAdminDealsPage } from "@/lib/admin/deals/queries";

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
    filters.status !== "all" ||
    filters.management !== "all" ||
    filters.marketplaceSlug !== undefined ||
    filters.minScore !== undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Deal</h1>
        <p className="mt-1 text-sm text-ink-500">
          Semua rekod deal dikesan — setiap status dan sumber pengurusan.
        </p>
      </div>

      <AdminDealFilterForm filters={filters} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.deals.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada deal yang sepadan dengan filter ini."
              : "Belum ada deal direkodkan."
          }
          clearFiltersHref="/admin/deals"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total} deal
          </p>

          <AdminDealsTable deals={result.deals} />

          <DealPagination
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
