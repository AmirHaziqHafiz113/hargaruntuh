/**
 * Pure base64 / base64url encode-decode over Uint8Array — no Node `Buffer`
 * (not available in the Cloudflare Workers runtime this codebase ships to;
 * `btoa`/`atob` are the portable Web Platform primitives available in both
 * Workers and this project's vitest/Node test environment). Used by
 * src/security/crypto/token-cipher.ts (ciphertext/IV encoding) and
 * src/social/providers/x/oauth/pkce.ts (PKCE verifier/challenge encoding —
 * RFC 7636 requires the base64url alphabet with no padding).
 *
 * No secret material is ever logged or returned partially here — these are
 * pure encode/decode functions with no knowledge of what they're encoding.
 */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

/** Never throws — invalid base64 input resolves to null (fail closed), matching every other malformed-input path in this codebase's server-only modules. */
export function base64ToBytes(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);

    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }

    return bytes;
  } catch {
    return null;
  }
}

/** RFC 4648 §5 base64url, no padding — the form PKCE (RFC 7636) and cookie-safe tokens require. */
export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Never throws — invalid base64url input resolves to null. */
export function base64UrlToBytes(value: string): Uint8Array | null {
  const padLength = (4 - (value.length % 4)) % 4;
  const padded = value.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLength);

  return base64ToBytes(padded);
}
