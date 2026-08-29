import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminSocialFilterForm } from "@/components/admin/social/AdminSocialFilterForm";
import { AdminSocialTable } from "@/components/admin/social/AdminSocialTable";
import { SocialProviderReadinessCard } from "@/components/admin/social/SocialProviderReadinessCard";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { parseAdminSocialFilters } from "@/lib/admin/social/filters";
import { getAdminSocialPostsPage, getAdminSocialSummary } from "@/lib/admin/social/queries";
import { getSocialProviderReadiness } from "@/social/publishing/readiness";

export const metadata: Metadata = {
  title: "Admin Social Posts",
  robots: { index: false, follow: false },
};

/**
 * The admin review queue for the deal -> social candidate -> admin review ->
 * approved/scheduled pipeline. Read-only display + the moderation actions in
 * src/lib/admin/social/actions.ts — this page never publishes anything
 * externally itself; it only ever reads/writes `social_posts`.
 *
 * Protection is inherited from the (protected) route group's layout; every
 * action independently re-checks authorization too. No explicit
 * `dynamic`/`revalidate` export — reading `searchParams` already opts this
 * page into per-request dynamic rendering, same reasoning as every other
 * /admin/* list page.
 */
export default async function AdminSocialPage(props: PageProps<"/admin/social">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminSocialFilters(rawSearchParams);

  const [summaryResult, result] = await Promise.all([
    getAdminSocialSummary(),
    getAdminSocialPostsPage(filters),
  ]);

  const summary = summaryResult.status === "ok" ? summaryResult.summary : null;
  const providerReadiness = getSocialProviderReadiness();

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.status !== "all" ||
    filters.platform !== "all" ||
    filters.generationSource !== "all" ||
    filters.retry !== "all" ||
    filters.marketplaceSlug !== undefined ||
    filters.dealId !== undefined;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Pos Sosial</h1>
        <p className="mt-1 text-sm text-ink-500">
          Barisan semakan pos sosial — deal → calon sosial → semakan admin → giliran lulus/jadual. Tiada
          penerbitan luaran berlaku di sini.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          { label: "Menunggu Semakan", metric: summary ? { status: "ok", value: summary.pendingReview } : { status: "error" } },
          { label: "Diluluskan", metric: summary ? { status: "ok", value: summary.approved } : { status: "error" } },
          { label: "Dijadualkan", metric: summary ? { status: "ok", value: summary.scheduled } : { status: "error" } },
          { label: "Diterbitkan", metric: summary ? { status: "ok", value: summary.published } : { status: "error" } },
          { label: "Gagal", metric: summary ? { status: "ok", value: summary.failed } : { status: "error" } },
        ]}
      />

      <SocialProviderReadinessCard readiness={providerReadiness} />

      <AdminSocialFilterForm filters={filters} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.posts.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada pos sosial yang sepadan dengan filter ini."
              : "Belum ada pos sosial dicipta."
          }
          clearFiltersHref="/admin/social"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total} pos
          </p>

          <AdminSocialTable posts={result.posts} />

          <DealPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/social"
          />
        </>
      )}
    </div>
  );
}
