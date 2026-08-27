/**
 * Pure locale resolution — the exact CN/MY/OTHER fallback rules this task
 * requires. No database, no network, no Next.js request APIs.
 */

import { COUNTRY_LOCALE_MATRIX, isLocale, type CountryBucket, type CountryLocaleRule, type Locale } from "./config";

/** Falls back to the OTHER rule if `country` is somehow not a real bucket — defensive against a caller bypassing bucketCountry() and violating the type, never a crash. */
export function getCountryLocaleRule(country: CountryBucket): CountryLocaleRule {
  return COUNTRY_LOCALE_MATRIX[country] ?? COUNTRY_LOCALE_MATRIX.OTHER;
}

export function getAllowedLocales(country: CountryBucket): readonly Locale[] {
  return getCountryLocaleRule(country).allowed;
}

export function getDefaultLocale(country: CountryBucket): Locale {
  return getCountryLocaleRule(country).default;
}

export function isLocaleAllowedForCountry(locale: string, country: CountryBucket): locale is Locale {
  return isLocale(locale) && getAllowedLocales(country).includes(locale);
}

/**
 * The one function that decides what a visitor actually sees.
 *
 * `storedLocale` is whatever raw value came out of the `cheapskit_locale`
 * cookie (or null/undefined if absent) — untrusted input, exactly like any
 * other cookie. It is honored ONLY when it is both a real Locale AND
 * currently allowed for `country`; otherwise this silently falls back to
 * the country's own default. A malformed locale value is treated exactly
 * like "no cookie at all" — never an error, never a crash.
 *
 * This is the single source of truth "a stale cookie can never bypass the
 * region-language rule" — every caller (the public layout, the language
 * switcher's own validation, tests) goes through this same function.
 */
export function resolveLocale(country: CountryBucket, storedLocale: string | null | undefined): Locale {
  if (storedLocale && isLocaleAllowedForCountry(storedLocale, country)) {
    return storedLocale;
  }

  return getDefaultLocale(country);
}
