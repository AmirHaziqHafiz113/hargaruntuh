import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminAutoRefresh } from "@/components/admin/AdminAutoRefresh";
import { AdminImportErrorsTable } from "@/components/admin/imports/AdminImportErrorsTable";
import { AdminImportRunSummary } from "@/components/admin/imports/AdminImportRunSummary";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { buildErrorPageHref, readErrorPage } from "@/lib/admin/imports/filters";
import { getAdminImportErrorsPage, getAdminImportRunDetail } from "@/lib/admin/imports/queries";
import { requireAdmin } from "@/lib/auth/admin";

export const metadata: Metadata = {
  title: "Admin Import Run",
  robots: { index: false, follow: false },
};

/**
 * Read-only run detail — no rerun/retry controls. `getAdminImportRunDetail`
 * validates `id` as a UUID and returns `not_found` for anything malformed
 * or unknown, which maps to Next's `notFound()` the same way as any other
 * dynamic-segment page in this project.
 */
export default async function AdminImportRunDetailPage(props: PageProps<"/admin/imports/[id]">) {
  const { id } = await props.params;
  const rawSearchParams = await props.searchParams;

  // Cached by requireAdmin()/getCurrentAdmin() — the (protected) layout
  // already called this once for this same request, so this is a free
  // re-read, not a second lookup. Needed here to decide whether Recover
  // Stuck Run is even offered (super_admin only).
  const admin = await requireAdmin();

  const runResult = await getAdminImportRunDetail(id);

  if (runResult.status === "not_found") {
    notFound();
  }

  if (runResult.status === "error") {
    return (
      <div className="space-y-6">
        <Link href="/admin/imports" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          ← Back to Imports
        </Link>
        <AdminEmptyState tone="error" message="This import run is unavailable right now." />
      </div>
    );
  }

  const errorPage = readErrorPage(rawSearchParams);
  const errorsResult = await getAdminImportErrorsPage(id, errorPage);

  // Auto-refresh only while the run is genuinely still in flight — a
  // finished run's page never needs to poll for a status that will never
  // change again (deal-watcher task item 10's own "audit whether Admin
  // shows continuously Running" finding: the page itself never used to
  // refresh at all, regardless of the run's actual status).
  const isInFlight = runResult.run.status === "queued" || runResult.run.status === "running";

  return (
    <div className="space-y-6">
      {isInFlight ? <AdminAutoRefresh intervalSeconds={15} /> : null}
      <div>
        <Link href="/admin/imports" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          ← Back to Imports
        </Link>
        <h1 className="mt-2 text-xl font-bold text-ink-900">Import Run Details</h1>
      </div>

      <AdminImportRunSummary run={runResult.run} adminRole={admin.role} />

      <div>
        <h2 className="mb-3 text-sm font-semibold text-ink-900">Recorded Errors</h2>

        {errorsResult.status === "error" ? (
          <AdminEmptyState tone="error" message="The error list could not be loaded right now." />
        ) : (
          <>
            {errorsResult.total > 0 ? (
              <p className="mb-3 text-sm text-ink-500 tabular-nums">
                Showing {(errorsResult.page - 1) * errorsResult.pageSize + 1}–
                {Math.min(errorsResult.page * errorsResult.pageSize, errorsResult.total)} of{" "}
                {errorsResult.total} errors
              </p>
            ) : null}

            <AdminImportErrorsTable errors={errorsResult.errors} />

            {errorsResult.totalPages > 1 ? (
              <nav
                aria-label="Error pages"
                className="mt-4 flex items-center justify-center gap-4"
              >
                {errorsResult.page > 1 ? (
                  <Link
                    href={buildErrorPageHref(rawSearchParams, errorsResult.page - 1, id)}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
                  >
                    Previous
                  </Link>
                ) : (
                  <span className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300" aria-disabled="true">
                    Previous
                  </span>
                )}

                <span className="text-sm text-ink-500 tabular-nums">
                  Page {errorsResult.page} of {errorsResult.totalPages}
                </span>

                {errorsResult.page < errorsResult.totalPages ? (
                  <Link
                    href={buildErrorPageHref(rawSearchParams, errorsResult.page + 1, id)}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
                  >
                    Next
                  </Link>
                ) : (
                  <span className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300" aria-disabled="true">
                    Next
                  </span>
                )}
              </nav>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
