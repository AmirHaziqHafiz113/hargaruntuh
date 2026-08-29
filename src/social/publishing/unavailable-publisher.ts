/**
 * The explicit unavailable/no-op publisher (task section 9) — what
 * getSocialPublisher() (src/social/publishing/registry.ts) resolves x/threads
 * to today, since no real provider is connected. Makes zero network calls,
 * returns a safe non-retryable failure, and never marks a post published —
 * "do not silently succeed" (task's own instruction).
 */

import { publishFailure, type SocialPublishInput, type SocialPublisher } from "@/social/publisher";
import type { SocialPlatform } from "@/social/types";

/**
 * Non-retryable: retrying against a provider that was never configured in
 * the first place cannot succeed on its own — see
 * src/social/publishing/retry-policy.ts's classification of 'unavailable'.
 * A post that lands here stays `failed` with no automatic next attempt
 * scheduled until a real provider is registered and an admin manually
 * retries it (task section 15).
 */
export function createUnavailablePublisher(platform: SocialPlatform): SocialPublisher {
  return {
    platform,
    async publish(_post: SocialPublishInput) {
      return publishFailure({
        retryable: false,
        providerErrorCode: "unavailable",
        safeErrorSummary: `No real ${platform} publisher is configured yet.`,
      });
    },
  };
}
