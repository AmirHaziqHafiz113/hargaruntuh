"use server";

/**
 * The language-switch Server Action. Its entire validation logic is a
 * direct call to isLocaleAllowedForCountry() (src/i18n/locale.ts, already
 * covered by locale.test.ts's CN/ms, MY/zh-CN and OTHER/ms/zh-CN cases) —
 * this file adds no separate decision logic of its own to re-test.
 *
 * Never trusts the language switcher's own button options as the only
 * protection: the country is re-detected fresh, server-side, from request
 * headers on every call, and an unrecognized/disallowed requested locale is
 * silently ignored (falls back to whatever resolveLocale() would already
 * compute) rather than honored.
 */

import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";

import { LOCALE_COOKIE_MAX_AGE_SECONDS, LOCALE_COOKIE_NAME } from "./config";
import { resolveVisitorCountry } from "./country";
import { isLocaleAllowedForCountry } from "./locale";

export async function setLocaleAction(requestedLocale: string, _formData: FormData): Promise<void> {
  const headerList = await headers();
  const country = resolveVisitorCountry(headerList, process.env.NODE_ENV === "development");

  if (isLocaleAllowedForCountry(requestedLocale, country)) {
    const cookieStore = await cookies();

    cookieStore.set(LOCALE_COOKIE_NAME, requestedLocale, {
      path: "/",
      maxAge: LOCALE_COOKIE_MAX_AGE_SECONDS,
      sameSite: "lax",
    });
  }

  // Scoped to the public route group only — /admin never reads this cookie
  // and is not revalidated by this action.
  revalidatePath("/(public)", "layout");
}
