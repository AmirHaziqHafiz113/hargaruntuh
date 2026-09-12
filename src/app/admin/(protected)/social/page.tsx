import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminSocialFilterForm } from "@/components/admin/social/AdminSocialFilterForm";
import { AdminSocialTable } from "@/components/admin/social/AdminSocialTable";
import { CreateManualSocialPostButton } from "@/components/admin/social/CreateManualSocialPostButton";
import { GenerateSocialQueueButton } from "@/components/admin/social/GenerateSocialQueueButton";
import { SocialProviderReadinessCard } from "@/components/admin/social/SocialProviderReadinessCard";
import { AdminAlert } from "@/components/admin/ui/AdminAlert";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { parseAdminSocialFilters } from "@/lib/admin/social/filters";
import { getAdminSocialPostsPage, getAdminSocialSummary } from "@/lib/admin/social/queries";
import { loadSocialDeskTodayView } from "@/lib/admin/social-desk/today-queries";
import { SocialDeskPanel } from "@/components/admin/social-desk/SocialDeskPanel";
import { isSocialTokenEncryptionConfigured } from "@/security/crypto/config";
import { isXAppConfigured } from "@/social/providers/x/oauth/config";
import { getXConnectionSummary } from "@/social/providers/x/oauth/connection-status";
import { getSocialProviderReadiness } from "@/social/publishing/readiness";

export const metadata: Metadata = {
  title: "Admin Social Posts",
  robots: { index: false, follow: false },
};

const X_CONNECT_OUTCOME_MESSAGE: Record<string, { tone: "success" | "error"; message: string }> = {
  connected: { tone: "success", message: "X connected successfully." },
  denied: { tone: "error", message: "Permission was denied on X. The connection was not made." },
  expired: { tone: "error", message: "The connection transaction expired. Please try again." },
  not_configured: { tone: "error", message: "X is not fully configured for OAuth connection yet." },
  error: { tone: "error", message: "The X connection failed. Please try again." },
};

function firstSearchParamValue(value: string | string[] | undefined): string | null {
  if (Array.isArray(value)) {
    return value[0] ?? null;
  }

  return value ?? null;
}

/**
 * The admin review queue for the deal -> social candidate -> admin review ->
 * approved/scheduled pipeline, plus the free-form "Create Manual Post"
 * composer (task's own added feature — a manual post has no deal at all,
 * see src/lib/admin/social/actions.ts#createManualSocialPostAction). Both
 * paths converge on the exact same lifecycle: every new row starts
 * `pending_review`, moves through the same approve/reject/schedule actions,
 * and is picked up by the exact same publishing outbox — this page never
 * publishes anything externally itself; it only ever reads/writes
 * `social_posts`.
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

  const [summaryResult, result, xConnectionSummary, socialDeskView] = await Promise.all([
    getAdminSocialSummary(),
    getAdminSocialPostsPage(filters),
    getXConnectionSummary(),
    loadSocialDeskTodayView(),
  ]);

  const summary = summaryResult.status === "ok" ? summaryResult.summary : null;
  const providerReadiness = getSocialProviderReadiness();
  const xReadyToConnect = isXAppConfigured() && isSocialTokenEncryptionConfigured();

  const connectOutcomeParam = firstSearchParamValue(rawSearchParams.x);
  const connectOutcome = connectOutcomeParam !== null ? X_CONNECT_OUTCOME_MESSAGE[connectOutcomeParam] : undefined;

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
      <AdminPageHeader
        title="Social"
        description="Pick today's best deals, get ready-made platform copy, copy the image/caption/link, post manually, and mark it done — one deal at a time."
      />

      <SocialDeskPanel view={socialDeskView} />

      <details className="rounded-xl border border-line bg-surface">
        <summary className="cursor-pointer select-none px-5 py-3 text-sm font-semibold text-ink-700 hover:text-ink-900">
          Advanced — campaign review queue &amp; manual post composer
        </summary>
        <div className="space-y-6 border-t border-line p-5">
          <AdminPageHeader
            title="Social Posts"
            description="Deal → social candidate → admin review → approve/schedule queue. No external publishing happens here."
            actions={
              <div className="flex flex-wrap items-start gap-3">
                <GenerateSocialQueueButton />
                <CreateManualSocialPostButton />
              </div>
            }
          />

          <MetricCardGroup
            title="Summary"
            metrics={[
              { label: "Pending Review", metric: summary ? { status: "ok", value: summary.pendingReview } : { status: "error" } },
              { label: "Approved", metric: summary ? { status: "ok", value: summary.approved } : { status: "error" } },
              { label: "Scheduled", metric: summary ? { status: "ok", value: summary.scheduled } : { status: "error" } },
              { label: "Published", metric: summary ? { status: "ok", value: summary.published } : { status: "error" } },
              { label: "Failed", metric: summary ? { status: "ok", value: summary.failed } : { status: "error" } },
            ]}
          />

          {connectOutcome ? <AdminAlert tone={connectOutcome.tone}>{connectOutcome.message}</AdminAlert> : null}

          <SocialProviderReadinessCard
            readiness={providerReadiness}
            xConnection={xConnectionSummary}
            xReadyToConnect={xReadyToConnect}
          />

          <AdminSocialFilterForm filters={filters} />

          {result.status === "error" ? (
            <AdminEmptyState tone="error" message="Social posts are unavailable right now." />
          ) : result.posts.length === 0 ? (
            <AdminEmptyState
              tone={hasActiveFilters ? "empty-filtered" : "empty"}
              message={
                hasActiveFilters
                  ? "No social posts match these filters."
                  : "No social posts have been created yet."
              }
              clearFiltersHref="/admin/social"
            />
          ) : (
            <>
              <p className="text-sm text-ink-500 tabular-nums">
                Showing {(result.page - 1) * result.pageSize + 1}–
                {Math.min(result.page * result.pageSize, result.total)} of {result.total} posts
              </p>

              <AdminSocialTable posts={result.posts} />

              <AdminPagination
                page={result.page}
                totalPages={result.totalPages}
                searchParams={rawSearchParams}
                basePath="/admin/social"
              />
            </>
          )}
        </div>
      </details>
    </div>
  );
}
