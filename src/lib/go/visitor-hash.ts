/**
 * A short-lived, non-reversible, daily-rotating "visitor hash" for
 * approximating unique /go clicks — WITHOUT ever storing a raw IP address.
 *
 * sha256(ip + "|" + userAgent + "|" + VISITOR_HASH_SECRET + "|" + today's
 * Malaysia Time calendar date). Same visitor, same MYT day -> same hash (so
 * a repeat click within one day is recognized as the same "unique"
 * visitor). Different MYT day -> a completely different hash (the date is
 * baked into the hashed input itself), so this can never be used to build
 * a persistent cross-day profile — that is the entire point of the daily
 * rotation, per this feature's own privacy requirement.
 *
 * The MYT day boundary (not UTC) deliberately matches the analytics
 * dashboard's own day boundary (src/lib/admin/analytics/date-range.ts's
 * startOfTodayInMalaysia, reused directly below) — a click just after MYT
 * midnight rotates into the same "day" the dashboard itself considers
 * "today", rather than rotating up to 8 hours early/late against it.
 *
 * Uses Web Crypto (`crypto.subtle`), available in both the Cloudflare
 * Workers runtime and Node's test environment — no extra dependency.
 */

import "server-only";

import { startOfTodayInMalaysia } from "@/lib/admin/analytics/date-range";

const encoder = new TextEncoder();

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * The rotating component of the salt: the UTC instant Malaysia Time's
 * calendar day started, for whichever MYT day `now` falls on. This value
 * is identical for every `now` within the same MYT calendar day and
 * changes exactly at MYT midnight — its exact string form doesn't matter
 * (it's only ever fed into the hash, never displayed), only that it
 * rotates on the right boundary.
 */
function dailyRotationTag(now: Date): string {
  return startOfTodayInMalaysia(now).toISOString();
}

/**
 * Server-only, fixed secret component of the salt — never sent to a
 * client, never derived from anything request-specific. MUST come only
 * from `process.env.VISITOR_HASH_SECRET` — no hardcoded fallback: a
 * missing secret means computeVisitorHash returns null (visitor_hash is
 * nullable by design; see its own doc) rather than silently hashing with a
 * guessable, checked-into-source constant.
 */
const DAILY_SALT_SECRET = process.env.VISITOR_HASH_SECRET;

/**
 * Computes today's (MYT) visitor hash, or null when `ip` is unavailable
 * (the runtime could not safely read a client IP — e.g. local development
 * with no Cloudflare-set header) OR when VISITOR_HASH_SECRET is not
 * configured. Never throws, never blocks the caller: the /go redirect must
 * proceed regardless of this function's result.
 *
 * The raw `ip` argument is used ONLY as hash input here — this function
 * never writes it anywhere, logs it, or returns it.
 */
export async function computeVisitorHash(ip: string | null, userAgent: string | null, now: Date = new Date()): Promise<string | null> {
  const trimmedIp = ip?.trim();

  if (!trimmedIp || !DAILY_SALT_SECRET) {
    return null;
  }

  const raw = `${trimmedIp}|${userAgent?.trim() ?? ""}|${DAILY_SALT_SECRET}|${dailyRotationTag(now)}`;

  try {
    return await sha256Hex(raw);
  } catch (error) {
    console.error("[go] visitor hash computation failed:", error);

    return null;
  }
}
