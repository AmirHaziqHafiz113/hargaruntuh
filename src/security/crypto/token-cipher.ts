/**
 * Server-only authenticated-encryption boundary for secrets this codebase
 * must persist at rest (OAuth access/refresh tokens today — see
 * src/social/publishing/credentials/repository.ts — and the OAuth
 * transaction cookie payload — see
 * src/social/providers/x/oauth/transaction.ts, which deliberately REUSES
 * this same primitive rather than inventing a second one, per task's own
 * "if a signing/encryption primitive already exists, reuse it").
 *
 * AES-256-GCM via Web Crypto (`crypto.subtle`) — available natively in the
 * Cloudflare Workers runtime this project ships to (task's own "Web Crypto
 * compatible with Cloudflare Workers" requirement) and in this project's
 * vitest/Node test environment, with no extra dependency.
 *
 * -----------------------------------------------------------------------------
 * Envelope format: "v1:<base64url iv>:<base64url ciphertext+tag>"
 * -----------------------------------------------------------------------------
 * Versioned so a future format/algorithm change can coexist with
 * already-stored ciphertext (decryptToken() rejects any version it does not
 * recognize, rather than guessing). The IV is 12 bytes (96 bits — the
 * size AES-GCM is defined for), freshly random via `crypto.getRandomValues`
 * on every single encryptToken() call — never reused. Web Crypto's
 * AES-GCM `encrypt()` appends the 16-byte authentication tag to the
 * ciphertext itself, so no separate tag field is needed here.
 *
 * -----------------------------------------------------------------------------
 * Fails closed
 * -----------------------------------------------------------------------------
 * encryptToken() returns null (never throws) when the key is missing or
 * malformed — the same "not configured" signal isSocialTokenEncryptionConfigured()
 * reports. decryptToken() returns null on ANY failure: missing/malformed
 * key, malformed envelope (wrong shape, wrong version, invalid base64url),
 * or an authentication-tag mismatch (tampering, wrong key, corrupted
 * value) — `crypto.subtle.decrypt` itself throws in exactly that last
 * case, caught here and turned into the same null rather than a thrown
 * error propagating to a caller that might not expect one.
 *
 * The key is never logged, never returned to a caller, and never stored
 * anywhere but the env var it is read from.
 */

import "server-only";

import { base64UrlToBytes, base64ToBytes, bytesToBase64Url } from "./base64";

const ENVELOPE_VERSION = "v1";
const IV_BYTES = 12;
const KEY_BYTES = 32;

interface TokenEncryptionEnv {
  SOCIAL_TOKEN_ENCRYPTION_KEY?: string;
  [key: string]: string | undefined;
}

async function loadKey(env: TokenEncryptionEnv): Promise<CryptoKey | null> {
  const raw = env.SOCIAL_TOKEN_ENCRYPTION_KEY;

  if (typeof raw !== "string" || raw.trim().length === 0) {
    return null;
  }

  const bytes = base64ToBytes(raw.trim());

  if (bytes === null || bytes.length !== KEY_BYTES) {
    return null;
  }

  try {
    // Cast to BufferSource: TS's lib.dom Web Crypto typings expect an
    // ArrayBufferView<ArrayBuffer>, but Uint8Array's own inferred type
    // here is the more general ArrayBufferView<ArrayBufferLike> (which
    // also permits SharedArrayBuffer) — a nominal typing mismatch only,
    // not a real runtime concern (these buffers are always plain,
    // freshly-allocated ArrayBuffers, never shared).
    return await crypto.subtle.importKey("raw", bytes as BufferSource, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
  } catch {
    return null;
  }
}

/** Null when encryption is unavailable (key missing/malformed) — never throws. */
export async function encryptToken(plaintext: string, env: TokenEncryptionEnv = process.env): Promise<string | null> {
  const key = await loadKey(env);

  if (key === null) {
    return null;
  }

  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  try {
    const ciphertext = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: iv as BufferSource },
      key,
      new TextEncoder().encode(plaintext) as BufferSource
    );

    return `${ENVELOPE_VERSION}:${bytesToBase64Url(iv)}:${bytesToBase64Url(new Uint8Array(ciphertext))}`;
  } catch {
    return null;
  }
}

/** Null on ANY failure — unavailable key, malformed envelope, or a failed authentication check (tamper/wrong key). Never throws. */
export async function decryptToken(envelope: string, env: TokenEncryptionEnv = process.env): Promise<string | null> {
  const key = await loadKey(env);

  if (key === null) {
    return null;
  }

  const parts = envelope.split(":");

  if (parts.length !== 3 || parts[0] !== ENVELOPE_VERSION) {
    return null;
  }

  const iv = base64UrlToBytes(parts[1]);
  const ciphertext = base64UrlToBytes(parts[2]);

  if (iv === null || ciphertext === null || iv.length !== IV_BYTES) {
    return null;
  }

  try {
    const plaintext = await crypto.subtle.decrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, ciphertext as BufferSource);

    return new TextDecoder().decode(plaintext);
  } catch {
    return null;
  }
}
