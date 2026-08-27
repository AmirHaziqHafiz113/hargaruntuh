import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AdminImportErrorsTable } from "@/components/admin/imports/AdminImportErrorsTable";
import { AdminImportRunSummary } from "@/components/admin/imports/AdminImportRunSummary";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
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
          ← Kembali ke Import
        </Link>
        <DealsStateMessage tone="error" />
      </div>
    );
  }

  const errorPage = readErrorPage(rawSearchParams);
  const errorsResult = await getAdminImportErrorsPage(id, errorPage);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/admin/imports" className="text-sm font-semibold text-ink-500 hover:text-ink-900">
          ← Kembali ke Import
        </Link>
        <h1 className="mt-2 text-xl font-bold text-ink-900">Butiran Larian Import</h1>
      </div>

      <AdminImportRunSummary run={runResult.run} adminRole={admin.role} />

      <div>
        <h2 className="mb-3 text-sm font-semibold text-ink-900">Ralat Direkodkan</h2>

        {errorsResult.status === "error" ? (
          <DealsStateMessage tone="error" message="Senarai ralat tidak dapat dimuatkan buat masa ini." />
        ) : (
          <>
            {errorsResult.total > 0 ? (
              <p className="mb-3 text-sm text-ink-500 tabular-nums">
                Menunjukkan {(errorsResult.page - 1) * errorsResult.pageSize + 1}–
                {Math.min(errorsResult.page * errorsResult.pageSize, errorsResult.total)} daripada{" "}
                {errorsResult.total} ralat
              </p>
            ) : null}

            <AdminImportErrorsTable errors={errorsResult.errors} />

            {errorsResult.totalPages > 1 ? (
              <nav
                aria-label="Halaman ralat"
                className="mt-4 flex items-center justify-center gap-4"
              >
                {errorsResult.page > 1 ? (
                  <Link
                    href={buildErrorPageHref(rawSearchParams, errorsResult.page - 1, id)}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
                  >
                    Sebelum
                  </Link>
                ) : (
                  <span className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300" aria-disabled="true">
                    Sebelum
                  </span>
                )}

                <span className="text-sm text-ink-500 tabular-nums">
                  Halaman {errorsResult.page} daripada {errorsResult.totalPages}
                </span>

                {errorsResult.page < errorsResult.totalPages ? (
                  <Link
                    href={buildErrorPageHref(rawSearchParams, errorsResult.page + 1, id)}
                    className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
                  >
                    Seterusnya
                  </Link>
                ) : (
                  <span className="inline-flex h-10 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-300" aria-disabled="true">
                    Seterusnya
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
