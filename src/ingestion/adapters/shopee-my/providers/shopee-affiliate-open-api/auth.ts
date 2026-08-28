/**
 * Authentication/signing boundary for Shopee Affiliate Open API requests —
 * deliberately separate from graphql-client.ts (which only knows how to
 * send whatever headers it's given) and from the operations layer (which
 * only knows how to build a request body and parse a response). This is
 * the ONE seam a real signing implementation plugs into once Shopee's
 * Malaysia signing scheme is confirmed.
 *
 * No concrete, "this computes a real Shopee signature" implementation
 * exists here — see createUnverifiedSigningStrategy's own doc for why.
 */

import type { BuildGraphQlHeaders, GraphQlRequestHeaders } from "./graphql-client";

/** Never logged, never included in a GraphQlClientError, never returned from `sign()` itself — only DERIVED values (a computed signature, the appId, a timestamp) may appear in the headers `sign()` returns. */
export interface ShopeeAffiliateCredentials {
  appId: string;
  secret: string;
}

export interface SigningInput {
  /** The exact serialized request body being sent — see BuildGraphQlHeaders's own doc on why a signature must be computed over these exact bytes. */
  payload: string;
  /** Unix seconds. Passed in rather than read from Date.now() internally, so a signing strategy stays deterministic and testable. */
  timestamp: number;
}

export interface AffiliateSigningStrategy {
  /** Produces the request headers needed to authenticate one request. */
  sign(input: SigningInput, credentials: ShopeeAffiliateCredentials): GraphQlRequestHeaders;
}

/**
 * PROVISIONAL. Shopee's real Affiliate Open API signing algorithm for the
 * Malaysia marketplace is NOT confirmed — this codebase has no API access
 * until Shopee's approval (see the task this shipped under), so there is
 * nothing to verify a signing implementation against yet. This strategy
 * throws unconditionally rather than silently computing a signature with a
 * guessed algorithm that could look plausible in tests but be simply wrong
 * against the real API — a wrong-but-confident signer is worse than an
 * honest "not implemented".
 *
 * Other Shopee Open Platform APIs commonly sign via
 * HMAC-SHA256(appId + timestamp + payload + secret) or a similar
 * concatenation, but that detail is NOT confirmed for the Affiliate Open
 * API / Malaysia region specifically and must not be trusted as correct
 * until Shopee's own documentation confirms it. When it is, replace the
 * body of `sign()` below — every other layer (graphql-client.ts,
 * operations/, mapping.ts, provider.ts) already depends only on the
 * AffiliateSigningStrategy interface, not on any concrete algorithm, so no
 * other file needs to change.
 */
export function createUnverifiedSigningStrategy(): AffiliateSigningStrategy {
  return {
    sign(): GraphQlRequestHeaders {
      throw new Error(
        "Shopee Affiliate Open API signing is not implemented — the real signing algorithm must be confirmed against Shopee's Malaysia Affiliate Open API documentation after approval before this provider can make a real request."
      );
    },
  };
}

/**
 * Adapts an AffiliateSigningStrategy + credentials into the
 * BuildGraphQlHeaders shape graphql-client.ts's executeGraphQlRequest
 * expects — the one place `now` (wall-clock time) enters this whole
 * pipeline, so every other layer stays deterministic/testable.
 */
export function toBuildGraphQlHeaders(
  strategy: AffiliateSigningStrategy,
  credentials: ShopeeAffiliateCredentials,
  now: () => number = () => Math.floor(Date.now() / 1000)
): BuildGraphQlHeaders {
  return (serializedBody: string) => strategy.sign({ payload: serializedBody, timestamp: now() }, credentials);
}
