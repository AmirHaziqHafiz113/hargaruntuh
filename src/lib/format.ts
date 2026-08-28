/**
 * Formatting helpers. Deliberately dependency-free and deterministic so server
 * and client render the exact same string.
 *
 * The date/time helpers below accept an optional `Locale` (src/i18n/config.ts)
 * and default to `"ms"` when omitted — every existing /admin call site
 * (Malay-only, out of this redesign's scope) keeps its exact prior behavior
 * unchanged without needing to pass anything. Public call sites (DealCard,
 * ProductPriceHistoryTable, PriceHistoryChart) pass the visitor's actual
 * locale so relative/absolute dates render in their own language instead of
 * always in Malay — using `Intl.RelativeTimeFormat`/`Intl.DateTimeFormat`
 * rather than hand-maintained per-locale strings, so correctness comes from
 * the platform's own locale data, not a hardcoded phrase table.
 */

import type { Locale } from "@/i18n/config";

/** Formats a Ringgit amount, e.g. 1299.9 -> "RM 1,299.90". */
export function formatPrice(amount: number): string {
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount < 0 ? "-" : ""}RM ${grouped}.${cents}`;
}

/** Maps Cheapskit's own locale codes to a concrete BCP-47 tag for Intl formatting. Malaysia-anchored for en/ms (this is a Malaysia-first product); zh-CN as-is. */
const INTL_LOCALE_TAG: Record<Locale, string> = {
  en: "en-MY",
  ms: "ms-MY",
  "zh-CN": "zh-CN",
};

/** Short date, e.g. "23 Aug". Deterministic: explicit locale/timezone, never the host's default. */
export function formatShortDate(isoDate: string, locale: Locale = "ms"): string {
  return new Date(isoDate).toLocaleDateString(INTL_LOCALE_TAG[locale], {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

/** Absolute date + time, e.g. "23 Aug 2026, 3:45 PM". Deterministic: explicit locale/timezone, never the host's default. */
export function formatDateTime(isoDate: string, locale: Locale = "ms"): string {
  return new Date(isoDate).toLocaleString(INTL_LOCALE_TAG[locale], {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

const RELATIVE_TIME_UNITS: Array<{ unit: Intl.RelativeTimeFormatUnit; seconds: number }> = [
  { unit: "day", seconds: 86_400 },
  { unit: "hour", seconds: 3_600 },
  { unit: "minute", seconds: 60 },
];

/** Locale-correct relative time, e.g. "3 hours ago" / "3 jam lalu" / "3小时前", via Intl.RelativeTimeFormat — never a hand-maintained phrase table. */
export function formatTimeAgo(isoDate: string, locale: Locale = "ms", now: Date = new Date()): string {
  const diffSeconds = Math.round((now.getTime() - new Date(isoDate).getTime()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(INTL_LOCALE_TAG[locale], { numeric: "auto" });

  for (const { unit, seconds } of RELATIVE_TIME_UNITS) {
    if (Math.abs(diffSeconds) >= seconds) {
      return rtf.format(-Math.round(diffSeconds / seconds), unit);
    }
  }

  return rtf.format(0, "minute");
}
