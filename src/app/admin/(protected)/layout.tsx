import type { Metadata } from "next";
import Link from "next/link";

import { adminNav } from "@/config/admin-nav";
import { requireAdmin } from "@/lib/auth/admin";
import { signOutAction } from "@/lib/auth/actions";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

/**
 * Operational data (deal/import/click counts) must never be served stale
 * from a cache — every /admin request re-runs requireAdmin() and re-queries
 * the dashboard fresh. This is the App Router's explicit opt-out rather than
 * relying on an unstated default (see node_modules/next/dist/docs/.../route-segment-config
 * for `dynamic`); it applies to this whole (protected) subtree, including
 * future pages placed in it.
 */
export const dynamic = "force-dynamic";

/**
 * Enforces admin authorization for every route under this group — currently
 * just /admin itself, but any future /admin/* page placed in this
 * `(protected)` group inherits this check automatically without needing to
 * remember to call requireAdmin() itself.
 *
 * requireAdmin() redirects unauthenticated visitors to /admin/login, and
 * safely denies (also via /admin/login, with a generic message — see that
 * page) an authenticated user who isn't an active row in `admin_users`. It
 * never returns for either of those cases, so reaching the shell below
 * already proves the visitor is an active admin — the identity it returns is
 * used directly for the shell's email/role display, so pages nested inside
 * this layout do not need to call requireAdmin() again just to show who is
 * signed in.
 *
 * `/admin/login` itself lives OUTSIDE this route group specifically so it
 * never triggers this same check — otherwise an unauthenticated visit to
 * the login page would redirect to itself forever.
 *
 * Note: this renders inside the root layout's existing public
 * `<SiteHeader>`/`<SiteFooter>` (src/app/layout.tsx applies to every route,
 * admin included) — this task does not touch public pages or that shared
 * root layout, so the admin shell below is intentionally self-contained
 * rather than trying to replace the public chrome around it. Revisit once a
 * dedicated admin UI pass is in scope.
 */
export default async function ProtectedAdminLayout({
  children,
}: LayoutProps<"/admin">) {
  const admin = await requireAdmin();

  return (
    <div className="bg-canvas">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6 lg:px-8">
          <Link href="/admin" className="text-base font-bold text-ink-900">
            HargaRuntuh <span className="text-brand-600">Admin</span>
          </Link>

          <nav
            aria-label="Navigasi admin"
            className="no-scrollbar order-3 flex w-full items-center gap-1 overflow-x-auto sm:order-none sm:w-auto sm:flex-1"
          >
            {adminNav.map((item) =>
              item.enabled ? (
                <Link
                  key={item.href}
                  href={item.href}
                  className="rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-700 hover:bg-canvas hover:text-ink-900"
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  key={item.href}
                  title="Belum tersedia"
                  className="rounded-lg px-3 py-1.5 text-sm font-medium whitespace-nowrap text-ink-300"
                >
                  {item.label}
                </span>
              )
            )}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <div className="text-right text-xs leading-tight">
              <p className="font-medium text-ink-900">{admin.email ?? admin.userId}</p>
              <p className="text-ink-500">{admin.role}</p>
            </div>
            <form action={signOutAction}>
              <button
                type="submit"
                className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-3 text-sm font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
              >
                Log Keluar
              </button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
