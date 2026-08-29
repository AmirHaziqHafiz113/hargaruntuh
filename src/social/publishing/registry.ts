/**
 * getSocialPublisher() — the ONE lookup src/social/publishing/outbox-service.ts
 * (and anything else that needs a publisher) uses. Never socialPublisherRegistry
 * (src/social/publisher.ts) directly, so the x/threads unavailable-provider
 * fallback lives in exactly one place.
 *
 * Deliberately stateless: no module-level mutation of the shared registry
 * (no "bootstrap once" flag to reason about, safe to import from a test
 * without side effects on a shared singleton). A REAL provider, once
 * built, registers itself into socialPublisherRegistry — the moment it
 * does, getSocialPublisher() for that platform returns it instead of the
 * fallback, with no code change here.
 */

import { socialPublisherRegistry, type SocialPublisher } from "@/social/publisher";
import type { SocialPlatform } from "@/social/types";

import { createUnavailablePublisher } from "./unavailable-publisher";

/**
 * Cheapskit's default automated targets (src/social/automation/config.ts's
 * AUTO_SOCIAL_DEFAULT_PLATFORMS) — the two platforms this task explicitly
 * asks for an unavailable/no-op provider today. Any OTHER platform
 * (facebook/instagram/telegram/tiktok — "future") with nothing registered
 * simply returns undefined, exactly like socialPublisherRegistry.get()
 * already does — this task does not pretend those are configured either.
 */
const UNAVAILABLE_FALLBACK_PLATFORMS: readonly SocialPlatform[] = ["x", "threads"];

export function getSocialPublisher(platform: SocialPlatform): SocialPublisher | undefined {
  const registered = socialPublisherRegistry.get(platform);

  if (registered) {
    return registered;
  }

  if (UNAVAILABLE_FALLBACK_PLATFORMS.includes(platform)) {
    return createUnavailablePublisher(platform);
  }

  return undefined;
}
