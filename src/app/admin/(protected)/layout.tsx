import type { Metadata } from "next";

import { AdminShell } from "@/components/admin/shell/AdminShell";
import { requireAdmin } from "@/lib/auth/admin";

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
 * never returns for either of those cases, so reaching AdminShell below
 * already proves the visitor is an active admin — the identity it returns
 * is passed straight to AdminShell for the sidebar/top bar's identity
 * display, so pages nested inside this layout do not need to call
 * requireAdmin() again just to show who is signed in.
 *
 * `/admin/login` itself lives OUTSIDE this route group specifically so it
 * never triggers this same check — otherwise an unauthenticated visit to
 * the login page would redirect to itself forever.
 *
 * The admin shell (sidebar + top bar — src/components/admin/shell/AdminShell.tsx)
 * is a self-contained redesign of the previous horizontal-nav shell; it
 * renders INSIDE the root layout's <body> (src/app/layout.tsx applies to
 * every route, admin included) but never the public site's
 * <SiteHeader>/<SiteFooter> — /admin has its own dedicated chrome.
 */
export default async function ProtectedAdminLayout({
  children,
}: LayoutProps<"/admin">) {
  const admin = await requireAdmin();

  return <AdminShell admin={admin}>{children}</AdminShell>;
}
