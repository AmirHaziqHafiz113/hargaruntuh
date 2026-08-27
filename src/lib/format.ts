/**
 * Formatting helpers. Deliberately dependency-free and deterministic so server
 * and client render the exact same string.
 */

/** Formats a Ringgit amount, e.g. 1299.9 -> "RM 1,299.90". */
export function formatPrice(amount: number): string {
  const [whole, cents] = Math.abs(amount).toFixed(2).split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${amount < 0 ? "-" : ""}RM ${grouped}.${cents}`;
}

/** Short date, e.g. "23 Ogs". Deterministic: explicit locale/timezone, never the host's default. */
export function formatShortDate(isoDate: string): string {
  return new Date(isoDate).toLocaleDateString("ms-MY", {
    day: "2-digit",
    month: "short",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

/** Absolute date + time, e.g. "23 Ogs 2026, 3:45 PM". Deterministic: explicit locale/timezone, never the host's default. */
export function formatDateTime(isoDate: string): string {
  return new Date(isoDate).toLocaleString("ms-MY", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kuala_Lumpur",
  });
}

/** Short Malay relative time, e.g. "3 jam lalu". */
export function formatTimeAgo(isoDate: string, now: Date = new Date()): string {
  const diffMinutes = Math.round(
    (now.getTime() - new Date(isoDate).getTime()) / 60_000,
  );

  if (diffMinutes < 1) return "baru sahaja";
  if (diffMinutes < 60) return `${diffMinutes} minit lalu`;

  const diffHours = Math.round(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours} jam lalu`;

  const diffDays = Math.round(diffHours / 24);
  return `${diffDays} hari lalu`;
}
