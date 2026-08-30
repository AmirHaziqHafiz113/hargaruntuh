/**
 * Presence/format check ONLY for SOCIAL_TOKEN_ENCRYPTION_KEY — mirrors
 * every other config.ts split in this codebase (src/social/providers/x/config.ts,
 * src/security/turnstile/config.ts): safe to import anywhere, never
 * server-only-guarded, and never returns or logs the key material itself —
 * only a boolean.
 *
 * DO NOT set SOCIAL_TOKEN_ENCRYPTION_KEY anywhere in this repo (task's own
 * "Do NOT set the key" instruction) — isSocialTokenEncryptionConfigured()
 * is deliberately false in every environment today. See token-cipher.ts
 * for the actual encrypt/decrypt boundary that reads the key VALUE.
 */

import { base64ToBytes } from "./base64";

/** AES-256-GCM — see token-cipher.ts. */
const REQUIRED_KEY_BYTES = 32;

interface TokenEncryptionEnv {
  SOCIAL_TOKEN_ENCRYPTION_KEY?: string;
  [key: string]: string | undefined;
}

/**
 * True only when SOCIAL_TOKEN_ENCRYPTION_KEY is set to a value that decodes
 * (as standard base64) to exactly 32 bytes — a syntactically valid
 * AES-256-GCM key. A present-but-malformed value (wrong length, not valid
 * base64) is treated the same as "not configured", not as a runtime error
 * here — token-cipher.ts's own functions fail closed either way.
 */
export function isSocialTokenEncryptionConfigured(env: TokenEncryptionEnv = process.env): boolean {
  const raw = env.SOCIAL_TOKEN_ENCRYPTION_KEY;

  if (typeof raw !== "string" || raw.trim().length === 0) {
    return false;
  }

  const bytes = base64ToBytes(raw.trim());

  return bytes !== null && bytes.length === REQUIRED_KEY_BYTES;
}
