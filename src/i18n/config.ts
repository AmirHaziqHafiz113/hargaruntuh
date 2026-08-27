/**
 * Central country/locale matrix for Cheapskit's public-site localization.
 *
 * Pure data + pure lookups only — no database, no network, no Next.js
 * request APIs (those live in country.ts/locale.ts, which read this
 * matrix). This is the SINGLE place the CN/MY/OTHER language rules are
 * defined; nothing else in the app should hardcode this matrix again.
 */

export const LOCALES = ["en", "ms", "zh-CN"] as const;
export type Locale = (typeof LOCALES)[number];

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

/**
 * The three visitor "buckets" this task defines. Every other country code
 * (or a missing/malformed one) collapses to "OTHER" — see country.ts.
 */
export const COUNTRY_BUCKETS = ["CN", "MY", "OTHER"] as const;
export type CountryBucket = (typeof COUNTRY_BUCKETS)[number];

export interface CountryLocaleRule {
  default: Locale;
  /** Order matters only for UI display (e.g. the switcher's button order) — resolution itself checks membership, not position. */
  allowed: readonly Locale[];
}

/**
 * The exact matrix required by this task:
 *   CN    -> default zh-CN, allowed [zh-CN, en]
 *   MY    -> default en,    allowed [en, ms]
 *   OTHER -> default en,    allowed [en]
 */
export const COUNTRY_LOCALE_MATRIX: Record<CountryBucket, CountryLocaleRule> = {
  CN: { default: "zh-CN", allowed: ["zh-CN", "en"] },
  MY: { default: "en", allowed: ["en", "ms"] },
  OTHER: { default: "en", allowed: ["en"] },
};

/** Cookie storing the visitor's manually-chosen language. No PII — a single locale code. */
export const LOCALE_COOKIE_NAME = "cheapskit_locale";

/** One year, in seconds — a long-lived preference, not a session cookie. */
export const LOCALE_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365;

/** The real Cloudflare header in production. */
export const COUNTRY_HEADER_NAME = "cf-ipcountry";

/** Development-only override — see country.ts. Never honored outside NODE_ENV === "development". */
export const DEV_COUNTRY_OVERRIDE_HEADER_NAME = "x-cheapskit-dev-country";
