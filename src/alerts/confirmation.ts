/**
 * Pure confirmation-expiry policy for price alerts. No database, no clock —
 * every function takes `now` explicitly, same determinism rule as
 * src/lib/admin/analytics/date-range.ts.
 */

export const CONFIRMATION_TOKEN_TTL_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;

/** The `confirmation_expires_at` value to store for a freshly created (or renewed — see service.ts) pending alert. */
export function computeConfirmationExpiry(now: Date = new Date()): string {
  return new Date(now.getTime() + CONFIRMATION_TOKEN_TTL_HOURS * HOUR_MS).toISOString();
}

/** True when `expiresAt` (a stored `confirmation_expires_at`) is strictly in the past relative to `now`. A null `expiresAt` (should not normally happen for a pending_confirmation row, but defensive) is treated as expired — never treat "unknown expiry" as "still valid". */
export function isConfirmationExpired(expiresAt: string | null, now: Date = new Date()): boolean {
  if (expiresAt === null) {
    return true;
  }

  return new Date(expiresAt).getTime() <= now.getTime();
}
