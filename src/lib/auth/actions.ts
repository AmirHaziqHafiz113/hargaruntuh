"use server";

/**
 * Admin sign-in/sign-out. Both are plain Server Actions bound directly to a
 * `<form action={...}>` — no client JS, no API route of our own. Supabase
 * Auth owns credential verification entirely; nothing here hashes, stores,
 * or compares a password itself.
 */

import { redirect } from "next/navigation";

import { createSupabaseServerClient } from "@/lib/supabase-server";

/**
 * Authenticates against Supabase Auth ONLY — this never checks
 * `admin_users`. It always redirects to /admin on success, whether or not
 * that account turns out to be an admin: /admin's own requireAdmin()
 * (src/lib/auth/admin.ts) is what decides that, on the NEXT request. This
 * is deliberate: a successful sign-in must look identical here regardless
 * of admin status, so this step can never be used to learn whether a given
 * email is an admin account.
 *
 * No `signUp()` call exists anywhere in this file, or anywhere else in the
 * codebase — there is no public signup path.
 */
export async function signInAction(formData: FormData): Promise<void> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (email.length === 0 || password.length === 0) {
    redirect("/admin/login?error=1");
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    // Deliberately the same generic outcome for "no such account", "wrong
    // password", or any other Supabase Auth error — see the function doc.
    redirect("/admin/login?error=1");
  }

  redirect("/admin");
}

export async function signOutAction(): Promise<void> {
  const supabase = await createSupabaseServerClient();

  await supabase.auth.signOut();

  redirect("/admin/login");
}
