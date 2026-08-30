/**
 * The CONTRACT future platform publishers implement — Meta Graph API, TikTok
 * API, Telegram Bot API, X API, and whatever comes after. This file
 * deliberately contains NO implementation of any of them: no HTTP calls, no
 * OAuth, no credentials, no SDK imports. It exists so the rest of this
 * foundation (the admin actions, the publishing outbox — src/social/publishing/)
 * has a stable shape to code against before a single real integration is
 * built.
 *
 * `getSocialPublisher()` (src/social/publishing/registry.ts) is the actual
 * lookup a caller uses — it falls back to an explicit unavailable/no-op
 * provider for x/threads (src/social/publishing/unavailable-publisher.ts)
 * when nothing is registered here. `socialPublisherRegistry` below stays
 * genuinely empty by default: registering a REAL implementation is
 * explicitly out of scope for this task ("must NOT actually publish
 * anything" / "DO NOT call X, Threads, Meta, TikTok, Telegram or any
 * external API").
 */

import type { SocialPlatform } from "./types";

/**
 * What a real publish call needs — no more than that. `imageUrl` is optional
 * since not every post has one. `destinationUrl` is ALSO optional: it exists
 * for Cheapskit-generated deal posts (link generation/metadata/analytics/
 * preview — src/social/destination.ts), but a manual, admin-authored
 * text-only post legitimately has none (`destination_url` has been a
 * nullable column since supabase/migrations/0013_social_post_queue.sql —
 * "Null is allowed" — and every current SocialPublisher implementation
 * (X, Threads) only ever sends `caption`; neither reads this field at all).
 * A publisher must never require it, invent one from `caption`, or refuse to
 * publish a valid post for lacking one. `idempotencyKey` is stable per
 * (post, content_version, platform) — see src/social/publishing/idempotency.ts
 * — so a real provider that supports client-supplied idempotency can use it
 * to dedupe a retried submission on ITS side, closing the one edge case
 * Cheapskit's own claim/status guarantees cannot close alone (see
 * src/social/publishing/outbox-service.ts's own doc on the crash-after-
 * external-success case).
 */
export interface SocialPublishInput {
  id: string;
  platform: SocialPlatform;
  caption: string;
  destinationUrl: string | null;
  imageUrl: string | null;
  idempotencyKey: string;
}

/**
 * A short, stable MACHINE code — never a raw provider error payload/status
 * line. src/social/publishing/retry-policy.ts classifies each of these as
 * retryable or not; a real publisher implementation should report the code
 * that best matches what actually happened, not invent a new one per
 * provider.
 */
export const PUBLISH_ERROR_CODES = [
  "timeout",
  "network_error",
  "rate_limited",
  "server_error",
  "invalid_content",
  "unauthorized",
  "account_revoked",
  "unsupported_platform",
  "unavailable",
] as const;
export type PublishErrorCode = (typeof PUBLISH_ERROR_CODES)[number];

/**
 * The standardized result every publish attempt reports — success or
 * failure, never an exception for an ordinary provider-side failure (a
 * publisher SHOULD catch its own HTTP/SDK errors and translate them into
 * this shape; src/social/publishing/outbox-service.ts still defends
 * against one throwing anyway). Deliberately narrow: no raw API response
 * is ever a field here (task's own "never store raw API responses by
 * default") — `safeErrorSummary` is a short, human, already-sanitized
 * string a publisher builds itself, the same "never log the token/secret,
 * only a safe fact" discipline already established for
 * src/operations/monitoring/sanitize.ts.
 */
export interface PublishResult {
  success: boolean;
  /** Set only when success is true. */
  externalPostId: string | null;
  /** Set only when success is true AND the provider exposes a followable permalink. */
  externalPostUrl: string | null;
  /** Meaningful only when success is false — see PUBLISH_ERROR_CODES / retry-policy.ts's classification. Ignored (should be false) when success is true. */
  retryable: boolean;
  /** Set only when success is false. */
  providerErrorCode: PublishErrorCode | null;
  /** Set only when success is false — a short, safe, human summary, never a raw provider response. */
  safeErrorSummary: string | null;
}

/** `PublishResult` for a successful publish — externalPostUrl defaults to null (not every provider returns one). */
export function publishSuccess(input: { externalPostId: string; externalPostUrl?: string | null }): PublishResult {
  return {
    success: true,
    externalPostId: input.externalPostId,
    externalPostUrl: input.externalPostUrl ?? null,
    retryable: false,
    providerErrorCode: null,
    safeErrorSummary: null,
  };
}

/** `PublishResult` for a failed publish. */
export function publishFailure(input: {
  retryable: boolean;
  providerErrorCode: PublishErrorCode;
  safeErrorSummary: string;
}): PublishResult {
  return {
    success: false,
    externalPostId: null,
    externalPostUrl: null,
    retryable: input.retryable,
    providerErrorCode: input.providerErrorCode,
    safeErrorSummary: input.safeErrorSummary,
  };
}

export interface SocialPublisher {
  readonly platform: SocialPlatform;
  publish(post: SocialPublishInput): Promise<PublishResult>;
}

/**
 * A minimal, justified registry — not a speculative framework. Future
 * platform-specific publishers register themselves here by `platform`. A
 * real "actually publish this post" step looks one up via
 * getSocialPublisher() (src/social/publishing/registry.ts), never this
 * class directly, so the x/threads unavailable-provider fallback stays in
 * one place. Starts empty: registering a real implementation is explicitly
 * out of scope for this task.
 */
export class SocialPublisherRegistry {
  private readonly publishers = new Map<SocialPlatform, SocialPublisher>();

  register(publisher: SocialPublisher): void {
    this.publishers.set(publisher.platform, publisher);
  }

  /** Mainly for test teardown against the shared module-level singleton below — a real publisher, once registered, is not expected to unregister itself in production. */
  unregister(platform: SocialPlatform): void {
    this.publishers.delete(platform);
  }

  get(platform: SocialPlatform): SocialPublisher | undefined {
    return this.publishers.get(platform);
  }

  has(platform: SocialPlatform): boolean {
    return this.publishers.has(platform);
  }
}

/** The one registry instance a real publish step would register providers into — empty today. */
export const socialPublisherRegistry = new SocialPublisherRegistry();
