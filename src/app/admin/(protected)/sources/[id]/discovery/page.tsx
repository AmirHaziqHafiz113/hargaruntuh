import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminDiscoveredPagesTable } from "@/components/admin/imports/AdminDiscoveredPagesTable";
import { PreviewProductsPanel } from "@/components/admin/imports/PreviewProductsPanel";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { buildAdminQueryHref, parsePage, parsePageSize } from "@/lib/admin/query";
import { getAdminDiscoveredPagesPage, getAdminDiscoverySource } from "@/lib/admin/retailers/discovery-queries";
import { DEFAULT_DISCOVERED_PAGES_PAGE_SIZE, DISCOVERED_PAGES_PAGE_SIZE_OPTIONS } from "@/lib/admin/retailers/discovery-types";
import { requireAdmin } from "@/lib/auth/admin";

export const metadata: Metadata = {
  title: "Discovered Pages",
  robots: { index: false, follow: false },
};

/**
 * Read-only discovered-page inventory for one `web-crawl` source (Promo
 * Discovery Phase 2). No editing — see AdminDiscoveredPagesTable's own
 * doc. `getAdminDiscoverySource` already treats a non-`web-crawl` source
 * id as `not_found`, so this page 404s the same way for "wrong source
 * type" as it does for "no such source".
 *
 * Phase 3 adds PreviewProductsPanel — a purely READ/EXTRACT preview
 * (fetch + extract + normalize + validate) with no writes at all; see its
 * own doc and src/operations/retailers/preview-runner.ts.
 */
export default async function AdminSourceDiscoveryPage(props: PageProps<"/admin/sources/[id]/discovery">) {
  await requireAdmin();

  const { id } = await props.params;
  const rawSearchParams = await props.searchParams;

  if (!isValidUuid(id)) {
    notFound();
  }

  const sourceResult = await getAdminDiscoverySource(id);

  if (sourceResult.status === "not_found") {
    notFound();
  }

  const basePath = `/admin/sources/${id}/discovery`;

  if (sourceResult.status === "error") {
    return (
      <div className="space-y-6">
        <Link href="/admin/sources" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          ← Back to Sources
        </Link>
        <AdminEmptyState tone="error" message="This source is unavailable right now." />
      </div>
    );
  }

  const page = parsePage(rawSearchParams.page);
  const pageSize = parsePageSize(rawSearchParams.pageSize, DISCOVERED_PAGES_PAGE_SIZE_OPTIONS, DEFAULT_DISCOVERED_PAGES_PAGE_SIZE);
  const result = await getAdminDiscoveredPagesPage(id, page, pageSize);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/sources" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          ← Back to Sources
        </Link>
        <AdminPageHeader title={`Discovered Pages — ${sourceResult.source.name}`} description={sourceResult.source.rootUrl ?? undefined} />
      </div>

      <PreviewProductsPanel sourceId={id} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Discovered pages are unavailable right now." />
      ) : result.pages.length === 0 ? (
        <AdminEmptyState tone="empty" message="No pages discovered yet. Run &quot;Discover Deals&quot; from Sources first." />
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-ink-500 tabular-nums">
              Showing {(result.page - 1) * result.pageSize + 1}–
              {Math.min(result.page * result.pageSize, result.total)} of {result.total} pages
            </p>

            <div className="flex items-center gap-1 text-xs">
              {DISCOVERED_PAGES_PAGE_SIZE_OPTIONS.map((size) => (
                <Link
                  key={size}
                  href={buildAdminQueryHref(basePath, rawSearchParams, { pageSize: size, page: undefined })}
                  className={
                    size === result.pageSize
                      ? "rounded-lg bg-brand-500 px-2.5 py-1 font-semibold text-white"
                      : "rounded-lg border border-line px-2.5 py-1 font-semibold text-ink-700 hover:border-brand-300"
                  }
                >
                  {size}
                </Link>
              ))}
            </div>
          </div>

          <AdminDiscoveredPagesTable pages={result.pages} />

          <AdminPagination page={result.page} totalPages={result.totalPages} searchParams={rawSearchParams} basePath={basePath} />
        </>
      )}
    </div>
  );
}
