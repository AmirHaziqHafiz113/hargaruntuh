import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { getCurrentAdmin } from "@/lib/auth/admin";
import { signInAction, signOutAction } from "@/lib/auth/actions";

export const metadata: Metadata = {
  title: "Admin Login",
  robots: { index: false, follow: false },
};

/**
 * Public entry point into /admin — deliberately NOT under the
 * (protected) route group/layout that calls requireAdmin(), or checking a
 * SUPABASE user here would need to already be an admin just to reach the
 * form that lets them prove they are one.
 *
 * No signUp() call exists here or anywhere else in the codebase: there is
 * no "create account" link, no public signup. The first (and every) admin
 * account is created manually via the Supabase dashboard — see the
 * project's own report for the exact steps.
 */
export default async function AdminLoginPage(
  props: PageProps<"/admin/login">
) {
  const searchParams = await props.searchParams;

  // Already authenticated AND an active admin: no reason to see the login
  // form again. An authenticated user who is NOT an active admin must NOT
  // be redirected into /admin — see the `denied` branch below instead.
  const admin = await getCurrentAdmin();

  if (admin) {
    redirect("/admin");
  }

  const isDenied = searchParams.denied !== undefined;
  const hasError = searchParams.error !== undefined;

  return (
    <section className="flex min-h-[60vh] items-center justify-center px-4 py-16">
      <div className="w-full max-w-sm rounded-xl border border-line bg-surface p-6">
        <h1 className="text-xl font-bold text-ink-900">HargaRuntuh Admin</h1>
        <p className="mt-1 text-sm text-ink-500">Log masuk untuk teruskan.</p>

        {isDenied ? (
          <div className="mt-4 rounded-lg border border-line bg-canvas/60 p-3 text-sm text-ink-700">
            <p>Akaun log masuk ini tidak mempunyai akses admin.</p>
            <form action={signOutAction} className="mt-2">
              <button
                type="submit"
                className="text-sm font-semibold text-brand-600 hover:text-brand-700"
              >
                Log Keluar
              </button>
            </form>
          </div>
        ) : null}

        {hasError ? (
          <p className="mt-4 rounded-lg border border-line bg-canvas/60 p-3 text-sm text-ink-700">
            Emel atau kata laluan tidak sah.
          </p>
        ) : null}

        <form action={signInAction} className="mt-5 space-y-3">
          <div>
            <label
              htmlFor="admin-login-email"
              className="mb-1 block text-xs font-medium text-ink-500"
            >
              Emel
            </label>
            <input
              id="admin-login-email"
              name="email"
              type="email"
              required
              autoComplete="username"
              className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
            />
          </div>

          <div>
            <label
              htmlFor="admin-login-password"
              className="mb-1 block text-xs font-medium text-ink-500"
            >
              Kata Laluan
            </label>
            <input
              id="admin-login-password"
              name="password"
              type="password"
              required
              autoComplete="current-password"
              className="h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink-900"
            />
          </div>

          <button
            type="submit"
            className="h-10 w-full rounded-lg bg-brand-500 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Log Masuk
          </button>
        </form>
      </div>
    </section>
  );
}
