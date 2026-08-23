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

/** Whole-number discount percentage. Returns 0 when there is no saving. */
export function calculateDiscount(
  originalPrice: number,
  currentPrice: number,
): number {
  if (originalPrice <= 0 || currentPrice >= originalPrice) return 0;
  return Math.round(((originalPrice - currentPrice) / originalPrice) * 100);
}

/** Absolute amount saved, e.g. "RM 300.00". */
export function formatSavings(
  originalPrice: number,
  currentPrice: number,
): string {
  return formatPrice(Math.max(originalPrice - currentPrice, 0));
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
