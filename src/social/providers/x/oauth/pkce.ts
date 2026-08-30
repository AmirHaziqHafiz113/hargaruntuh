/**
 * RFC 7636 PKCE primitives for X's OAuth 2.0 Authorization Code flow, plus
 * the CSRF `state` parameter. Pure/no side effects beyond reading
 * `crypto.getRandomValues`/`crypto.subtle` (Web Crypto — available in both
 * the Cloudflare Workers runtime and this project's vitest environment, no
 * extra dependency).
 *
 * S256 only — `deriveCodeChallengeS256` is the ONLY challenge-derivation
 * function this module exports; there is deliberately no "plain" method
 * (task's own "Do NOT use 'plain' PKCE" instruction), even though X's
 * authorize endpoint accepts `code_challenge_method=plain` too.
 */

import { bytesToBase64Url } from "@/security/crypto/base64";

/**
 * RFC 7636 §4.1 requires the verifier's base64url-encoded form to be
 * 43–128 characters. 32 random bytes base64url-encodes to exactly 43
 * characters with no padding — the shortest valid length, still 256 bits
 * of entropy.
 */
const CODE_VERIFIER_BYTES = 32;

/** X's authorize endpoint documents `state` as accepted up to 500 characters; 32 random bytes (43 base64url chars) is comfortably within that with 256 bits of entropy. */
const STATE_BYTES = 32;

export function generateCodeVerifier(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(CODE_VERIFIER_BYTES)));
}

export function generateState(): string {
  return bytesToBase64Url(crypto.getRandomValues(new Uint8Array(STATE_BYTES)));
}

/** SHA-256(verifier), base64url-encoded — RFC 7636 §4.2's S256 transform. */
export async function deriveCodeChallengeS256(codeVerifier: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(codeVerifier));

  return bytesToBase64Url(new Uint8Array(digest));
}
