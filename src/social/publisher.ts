/**
 * The CONTRACT future platform publishers implement — Meta Graph API, TikTok
 * API, Telegram Bot API, X API, and whatever comes after. This file
 * deliberately contains NO implementation of any of them: no HTTP calls, no
 * OAuth, no credentials, no SDK imports. It exists so the rest of this
 * foundation (the admin actions, the eventual "publish" step) has a stable
 * shape to code against before a single real integration is built.
 *
 * A later task wires an actual implementation of `SocialPublisher` per
 * platform and registers it here. Nothing in this codebase calls
 * `.publish()` on anything today — see this task's own "must NOT actually
 * publish anything" constraint.
 */

import type { SocialPlatform } from "./types";

/** What a real publish call would need — no more than that. `imageUrl` is optional since not every post has one. */
export interface SocialPublishInput {
  id: string;
  platform: SocialPlatform;
  caption: string;
  destinationUrl: string;
  imageUrl: string | null;
}

/** What a real publish call would return on success. */
export interface SocialPublishResult {
  externalPostId: string;
  publishedAt: string;
  /** Whatever platform-specific detail is worth keeping (e.g. a permalink) — opaque to everything outside the specific publisher that produced it. */
  metadata?: Record<string, unknown>;
}

export interface SocialPublisher {
  readonly platform: SocialPlatform;
  publish(post: SocialPublishInput): Promise<SocialPublishResult>;
}

/**
 * A minimal, justified registry — not a speculative framework. Future
 * platform-specific publishers register themselves here by `platform`, and
 * a future "actually publish this post" step looks one up the same way
 * regardless of which platform it is. Starts empty: registering a real
 * implementation is explicitly out of scope for this task.
 */
export class SocialPublisherRegistry {
  private readonly publishers = new Map<SocialPlatform, SocialPublisher>();

  register(publisher: SocialPublisher): void {
    this.publishers.set(publisher.platform, publisher);
  }

  get(platform: SocialPlatform): SocialPublisher | undefined {
    return this.publishers.get(platform);
  }

  has(platform: SocialPlatform): boolean {
    return this.publishers.has(platform);
  }
}

/** The one registry instance a future publish step would use — empty today. */
export const socialPublisherRegistry = new SocialPublisherRegistry();
