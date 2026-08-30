import Link from "next/link";
import type { ReactNode } from "react";

import { signOutAction } from "@/lib/auth/actions";
import type { AdminIdentity } from "@/lib/auth/types";

import { AdminBreadcrumb } from "./AdminBreadcrumb";
import { AdminMobileNav } from "./AdminMobileNav";
import { AdminSidebarNav } from "./AdminSidebarNav";

interface AdminShellProps {
  admin: AdminIdentity;
  children: ReactNode;
}

/**
 * Desktop (lg+): fixed left sidebar (nav groups + admin identity/sign-out
 * at the bottom) + a top bar (breadcrumb, plus a compact read-only
 * identity chip on the far right) + the scrollable content area. Mobile:
 * the sidebar collapses entirely — AdminMobileNav's hamburger trigger
 * opens a drawer with the SAME nav list and its OWN identity/sign-out
 * block at the bottom, so "sign out" exists in exactly one interactive
 * place per viewport rather than being duplicated in both the sidebar and
 * the top bar at once (task's own "responsive... collapsed sidebar...
 * mobile drawer navigation" requirements).
 *
 * This component itself stays a Server Component and does NOT import
 * `adminNavGroups` — each nav item's `icon` is a React component
 * reference, which cannot be serialized across the Server -> Client
 * prop boundary. AdminSidebarNav/AdminMobileNav import the nav config
 * themselves instead (see AdminSidebarNav's doc comment).
 */
export function AdminShell({ admin, children }: AdminShellProps) {
  return (
    <div className="flex min-h-screen bg-canvas">
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-elevated lg:flex">
        <div className="flex h-16 items-center border-b border-line px-4">
          <Link href="/admin" className="text-sm font-bold text-ink-900">
            Cheapskit <span className="text-brand-600">Admin</span>
          </Link>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4">
          <AdminSidebarNav />
        </div>

        <div className="border-t border-line p-3">
          <div className="mb-2 px-1 text-xs leading-tight">
            <p className="truncate font-medium text-ink-900">{admin.email ?? admin.userId}</p>
            <p className="text-ink-500 capitalize">{admin.role.replace("_", " ")}</p>
          </div>
          <form action={signOutAction}>
            <button
              type="submit"
              className="inline-flex h-8 w-full items-center justify-center rounded-lg border border-line text-xs font-semibold text-ink-700 hover:border-brand-300 hover:text-brand-600"
            >
              Sign Out
            </button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-16 shrink-0 items-center gap-3 border-b border-line bg-header px-4 sm:px-6">
          <AdminMobileNav admin={admin} />
          <AdminBreadcrumb />

          <div className="ml-auto hidden text-right text-xs leading-tight lg:block">
            <p className="truncate font-medium text-ink-900">{admin.email ?? admin.userId}</p>
            <p className="text-ink-500 capitalize">{admin.role.replace("_", " ")}</p>
          </div>
        </header>

        <main className="flex-1 px-4 py-6 sm:px-6 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
