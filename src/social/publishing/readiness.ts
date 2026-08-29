/**
 * getSocialProviderReadiness() — a LOCAL-ONLY readiness summary for
 * src/app/admin/(protected)/social/page.tsx (task 9 section 13/14).
 *
 * "Local-only" is load-bearing: this never contacts X or Threads. It only
 * reads the same config-presence checks the registry itself uses
 * (isXPublisherConfigured()/isThreadsPublisherConfigured() — see
 * src/social/providers/x/config.ts and src/social/providers/threads/config.ts)
 * plus isSocialPublishingEnabled() (./feature-flag.ts). No token value is
 * read or exposed here — only booleans.
 *
 * `ready` mirrors src/social/publishing/registry.ts's own two-gate rule:
 * a platform is only truly usable when BOTH its credentials are configured
 * AND the global switch is on — configured alone is not "ready".
 */

import { isThreadsPublisherConfigured } from "../providers/threads";
import { isXPublisherConfigured } from "../providers/x";
import { isSocialPublishingEnabled } from "./feature-flag";

export interface SocialProviderReadiness {
  platform: "x" | "threads";
  configured: boolean;
  publishingEnabled: boolean;
  ready: boolean;
}

export function getSocialProviderReadiness(): SocialProviderReadiness[] {
  const publishingEnabled = isSocialPublishingEnabled();

  const configuredByPlatform: Record<"x" | "threads", boolean> = {
    x: isXPublisherConfigured(),
    threads: isThreadsPublisherConfigured(),
  };

  return (Object.keys(configuredByPlatform) as Array<"x" | "threads">).map((platform) => {
    const configured = configuredByPlatform[platform];

    return {
      platform,
      configured,
      publishingEnabled,
      ready: configured && publishingEnabled,
    };
  });
}
