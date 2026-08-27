/**
 * THE centralized per-request locale resolution for public pages.
 *
 * Wrapped in React's `cache()` — exactly the same pattern already
 * established by src/lib/auth/session.ts's `getCurrentUser` — so calling
 * this from a layout AND several pages/components within the same request
 * only reads headers()/cookies() and resolves the locale ONCE. No public
 * page/component should read `CF-IPCountry` or the locale cookie directly;
 * everything goes through this function instead.
 *
 * Calling headers()/cookies() opts every caller into per-request dynamic
 * rendering — an unavoidable, correct consequence of geo/cookie-based
 * personalization, not a mistake. See the task report for which
 * static/ISR pages this affects.
 *
 * Admin does not call this at all in this task — geo-based locale
 * selection must not affect /admin/*, and nothing under src/app/admin
 * imports this module.
 */

import "server-only";

import { cookies, headers } from "next/headers";
import { cache } from "react";

import { LOCALE_COOKIE_NAME, type CountryBucket, type Locale } from "./config";
import { resolveVisitorCountry } from "./country";
import { getAllowedLocales, getDefaultLocale, resolveLocale } from "./locale";

export interface LocaleContext {
  country: CountryBucket;
  /** The final, effective locale to render this request in. */
  locale: Locale;
  defaultLocale: Locale;
  /** What the language switcher may offer for this visitor's country — length 1 means "hide the switcher". */
  allowedLocales: readonly Locale[];
}

export const getLocaleContext = cache(async (): Promise<LocaleContext> => {
  const [headerList, cookieStore] = await Promise.all([headers(), cookies()]);

  const country = resolveVisitorCountry(headerList, process.env.NODE_ENV === "development");
  const storedLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value ?? null;
  const locale = resolveLocale(country, storedLocale);

  return {
    country,
    locale,
    defaultLocale: getDefaultLocale(country),
    allowedLocales: getAllowedLocales(country),
  };
});
