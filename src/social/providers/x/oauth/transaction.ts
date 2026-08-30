/**
 * The OAuth transaction — `state` + `code_verifier` + issue time — carried
 * across the redirect to X and back, entirely inside one encrypted,
 * HttpOnly cookie (no server-side session store needed for this). Reuses
 * src/security/crypto/token-cipher.ts's AES-256-GCM boundary rather than
 * inventing a second signing/encryption primitive or a JWT dependency
 * (task's own instructions on both points) — the cookie's authenticity AND
 * confidentiality both come from that same authenticated-encryption
 * envelope: a tampered cookie fails to decrypt at all (caught in
 * decodeXOAuthTransaction below), it never reaches "looks valid but has a
 * forged state".
 *
 * This module never touches `next/headers`/cookies() itself — the two
 * route handlers (src/app/api/admin/social/x/connect/route.ts,
 * src/app/api/auth/x/callback/route.ts) own reading/writing the actual
 * cookie; this module only encodes/decodes the VALUE, so it stays
 * unit-testable without mocking Next's request-scoped cookie jar.
 */

import "server-only";

import { decryptToken, encryptToken } from "@/security/crypto/token-cipher";

export const X_OAUTH_TRANSACTION_COOKIE_NAME = "x_oauth_txn";

/** Scopes the cookie to only ever be sent back on the one request that needs it — X's redirect straight to this path. */
export const X_OAUTH_TRANSACTION_COOKIE_PATH = "/api/auth/x/callback";

/** ~10 minutes, per task's own suggested transaction lifetime — long enough for a human to complete X's consent screen, short enough that an abandoned/leaked cookie stops being useful quickly. */
export const X_OAUTH_TRANSACTION_TTL_MS = 10 * 60 * 1000;

export interface XOAuthTransactionCookieOptions {
  httpOnly: true;
  secure: boolean;
  sameSite: "lax";
  path: string;
  maxAge: number;
}

/** `secure` follows NODE_ENV rather than being hardcoded true, so this cookie still works over the plain-HTTP `wrangler dev`/`vinext dev` loopback this codebase is verified against locally — task's own "Secure in production" wording already anticipates this is env-conditional. */
export function xOAuthTransactionCookieOptions(env: NodeJS.ProcessEnv = process.env): XOAuthTransactionCookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: X_OAUTH_TRANSACTION_COOKIE_PATH,
    maxAge: Math.floor(X_OAUTH_TRANSACTION_TTL_MS / 1000),
  };
}

interface XOAuthTransactionPayload {
  state: string;
  codeVerifier: string;
  issuedAt: number;
}

function isXOAuthTransactionPayload(value: unknown): value is XOAuthTransactionPayload {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const candidate = value as Record<string, unknown>;

  return (
    typeof candidate.state === "string" &&
    candidate.state.length > 0 &&
    typeof candidate.codeVerifier === "string" &&
    candidate.codeVerifier.length > 0 &&
    typeof candidate.issuedAt === "number" &&
    Number.isFinite(candidate.issuedAt)
  );
}

/** Null when encryption is unavailable (SOCIAL_TOKEN_ENCRYPTION_KEY missing/malformed) — the caller treats that as "cannot start a connect flow right now", never as an unencrypted fallback. */
export async function encodeXOAuthTransaction(
  input: { state: string; codeVerifier: string },
  now: Date = new Date()
): Promise<string | null> {
  const payload: XOAuthTransactionPayload = {
    state: input.state,
    codeVerifier: input.codeVerifier,
    issuedAt: now.getTime(),
  };

  return encryptToken(JSON.stringify(payload));
}

export type XOAuthTransactionResult =
  | { ok: true; state: string; codeVerifier: string }
  | { ok: false; reason: "missing" | "malformed" | "expired" };

/**
 * `missing` — no cookie value at all (never started, or already
 * consumed/cleared — this is how single-use/replay-rejection is enforced:
 * the route handler deletes the cookie on every terminal outcome, so a
 * replayed callback request simply has nothing to decode).
 * `malformed` — present but fails to decrypt (tampered, wrong/rotated key,
 * encryption unavailable) or doesn't parse into the expected shape.
 * `expired` — decrypts and parses fine, but `issuedAt` is older than
 * X_OAUTH_TRANSACTION_TTL_MS. Checked independently of the cookie's own
 * `maxAge` (defense in depth — the payload carries its own truth, not
 * just the browser's honoring of an expiry attribute).
 */
export async function decodeXOAuthTransaction(
  cookieValue: string | undefined,
  now: Date = new Date()
): Promise<XOAuthTransactionResult> {
  if (typeof cookieValue !== "string" || cookieValue.length === 0) {
    return { ok: false, reason: "missing" };
  }

  const decrypted = await decryptToken(cookieValue);

  if (decrypted === null) {
    return { ok: false, reason: "malformed" };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(decrypted);
  } catch {
    return { ok: false, reason: "malformed" };
  }

  if (!isXOAuthTransactionPayload(parsed)) {
    return { ok: false, reason: "malformed" };
  }

  if (now.getTime() - parsed.issuedAt > X_OAUTH_TRANSACTION_TTL_MS) {
    return { ok: false, reason: "expired" };
  }

  return { ok: true, state: parsed.state, codeVerifier: parsed.codeVerifier };
}

/**
 * Constant-time-where-practical string comparison for the `state`
 * check (task section 5). The length short-circuit leaks only the
 * LENGTH of a mismatch, never its content or position — the same
 * accepted tradeoff Node's own `crypto.timingSafeEqual` makes (it
 * requires equal-length buffers up front for the same reason). `state`
 * values here are always this module's own fixed-length generated
 * strings in the success path, so the length check essentially never
 * fires against real X responses — it only guards malformed/forged input.
 */
export function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
}
