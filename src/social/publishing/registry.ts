/**
 * getSocialPublisher() — the ONE lookup src/social/publishing/outbox-service.ts
 * (and anything else that needs a publisher) uses. Never socialPublisherRegistry
 * (src/social/publisher.ts) directly, so the x/threads real-vs-unavailable
 * provider decision lives in exactly one place.
 *
 * Deliberately stateless: no module-level mutation of the shared registry
 * (no "bootstrap once" flag to reason about, safe to import from a test
 * without side effects on a shared singleton). Priority order per call:
 *   1. An explicitly-registered publisher (socialPublisherRegistry) always
 *      wins — this keeps tests/future overrides able to take priority.
 *   2. For "x"/"threads": if the provider is configured (credentials
 *      present — isXPublisherConfigured()/isThreadsPublisherConfigured()),
 *      construct a fresh real publisher on demand.
 *   3. Otherwise, the unavailable no-op publisher.
 *
 * IMPORTANT — this is only ONE of two gates. Having credentials configured
 * here does NOT mean publishing actually happens: src/social/publishing/
 * outbox-service.ts independently checks isSocialPublishingEnabled() before
 * ever calling publish() on whatever this function returns. A provider can
 * be fully configured while the global switch is still off — see task 9
 * section 12 ("both must still require isSocialPublishingEnabled()").
 */

import { socialPublisherRegistry, type SocialPublisher } from "@/social/publisher";
import type { SocialPlatform } from "@/social/types";

import { createThreadsPublisher, isThreadsPublisherConfigured } from "../providers/threads";
import { createXPublisher, isXPublisherConfigured } from "../providers/x";
import { createUnavailablePublisher } from "./unavailable-publisher";

/**
 * Cheapskit's default automated targets (src/social/automation/config.ts's
 * AUTO_SOCIAL_DEFAULT_PLATFORMS) — the two platforms this task explicitly
 * asks for a real-or-unavailable provider today. Any OTHER platform
 * (facebook/instagram/telegram/tiktok — "future") with nothing registered
 * simply returns undefined, exactly like socialPublisherRegistry.get()
 * already does — this task does not pretend those are configured either.
 */
const UNAVAILABLE_FALLBACK_PLATFORMS: readonly SocialPlatform[] = ["x", "threads"];

function buildConfiguredPublisher(platform: SocialPlatform): SocialPublisher | undefined {
  if (platform === "x" && isXPublisherConfigured()) {
    return createXPublisher();
  }

  if (platform === "threads" && isThreadsPublisherConfigured()) {
    return createThreadsPublisher();
  }

  return undefined;
}

export function getSocialPublisher(platform: SocialPlatform): SocialPublisher | undefined {
  const registered = socialPublisherRegistry.get(platform);

  if (registered) {
    return registered;
  }

  const configured = buildConfiguredPublisher(platform);

  if (configured) {
    return configured;
  }

  if (UNAVAILABLE_FALLBACK_PLATFORMS.includes(platform)) {
    return createUnavailablePublisher(platform);
  }

  return undefined;
}
