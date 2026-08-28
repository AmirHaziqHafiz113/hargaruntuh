/**
 * Secure token generation/hashing for price-alert confirmation/unsubscribe
 * links. Marked "server-only" even though the Web Crypto APIs it uses
 * (`crypto.getRandomValues`, `crypto.subtle.digest`) are technically
 * available in a browser too: generating an alert's SECRET tokens must
 * never happen client-side, full stop — this guard exists to make that a
 * build-time guarantee, not just a convention.
 *
 * Only the HASH of a token is ever stored in the database
 * (`price_alerts.confirmation_token_hash` and, per-notification,
 * `price_alert_events.unsubscribe_token_hash` — see
 * supabase/migrations/0014_price_alerts.sql); the raw token exists only in
 * the URL sent to the visitor and is never written to any table.
 *
 * Uses the standard Web Crypto API directly (no Node-specific `crypto`
 * import) — the same API surface is globally available in both this
 * project's Vitest environment (Node 19+) and its actual Cloudflare Workers
 * runtime, so this code needs no environment-specific branching.
 */

import "server-only";

const TOKEN_BYTES = 32; // 256 bits of entropy — comfortably unguessable.

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** A fresh, unpredictable, URL-safe token — never derived from anything guessable (not a UUID, not time-based, not sequential). Generated server-side only. */
export function generateAlertToken(): string {
  const bytes = new Uint8Array(TOKEN_BYTES);
  crypto.getRandomValues(bytes);

  return base64UrlEncode(bytes);
}

/** SHA-256 of `token`, hex-encoded — the only form ever persisted. Deterministic (same token always hashes the same way), so a lookup is a plain equality match against the stored hash, never a scan comparing raw tokens. */
export async function hashAlertToken(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));

  return toHex(new Uint8Array(digest));
}

/**
 * Constant-time comparison of two hex strings — used as a defense-in-depth
 * check on top of the database's own indexed equality lookup (see
 * service.ts), so a timing difference in application code can never leak
 * how many leading hex characters of a guessed token happened to match.
 * Deliberately does NOT short-circuit on a length mismatch by returning
 * immediately without scanning — every call does the same constant amount
 * of work regardless of input.
 */
export function timingSafeEqualHex(a: string, b: string): boolean {
  const maxLength = Math.max(a.length, b.length);
  let diff = a.length === b.length ? 0 : 1;

  for (let i = 0; i < maxLength; i += 1) {
    const charA = i < a.length ? a.charCodeAt(i) : 0;
    const charB = i < b.length ? b.charCodeAt(i) : 0;

    diff |= charA ^ charB;
  }

  return diff === 0;
}
