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

/** Cloudflare's own raw header — set at the edge, but only when the zone has the "Add visitor location headers" feature enabled. Used as a fallback; see TRUSTED_COUNTRY_HEADER_NAME below for the primary signal. */
export const COUNTRY_HEADER_NAME = "cf-ipcountry";

/**
 * The internal, Worker-injected header carrying `request.cf.country` —
 * always available inside a Cloudflare Worker regardless of the
 * "add visitor location headers" zone setting, so this is the PRIMARY
 * country signal in production (see worker/index.ts and
 * src/i18n/cloudflare-request.ts, which build this header, and
 * resolveVisitorCountry in country.ts, which reads it first).
 *
 * NEVER trust this header if it could have come directly from a client —
 * it is only trustworthy because worker/index.ts unconditionally
 * strips/overwrites any client-supplied value before every request reaches
 * Next.js. Application code (this module and everything downstream) has no
 * way to verify that on its own; the guarantee lives entirely at the Worker
 * boundary.
 */
export const TRUSTED_COUNTRY_HEADER_NAME = "x-cheapskit-country";

/** Development-only override — see country.ts. Never honored outside NODE_ENV === "development". */
export const DEV_COUNTRY_OVERRIDE_HEADER_NAME = "x-cheapskit-dev-country";

/**
 * Marks a request as belonging to /admin (vs. the public site) — set by
 * src/proxy.ts on every request, read only by the root layout
 * (src/app/layout.tsx) to decide `<html lang>` without geo/locale logic ever
 * running for /admin. Not a security boundary: requireAdmin() (called by
 * every protected layout/page) remains the actual authorization check, same
 * as proxy.ts's own auth-refresh logic already documents.
 */
export const SECTION_HEADER_NAME = "x-cheapskit-section";
export const ADMIN_SECTION_VALUE = "admin";
export const PUBLIC_SECTION_VALUE = "public";
