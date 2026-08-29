/**
 * The single readiness boundary the outbox gates on before ever attempting
 * a real publish — mirrors src/social/automation/feature-flag.ts's
 * isAutomaticSocialGenerationEnabled() and src/alerts/delivery-config.ts's
 * isPriceAlertDeliveryConfigured() exactly: checks for an explicit "true"
 * value, not NODE_ENV alone.
 *
 * Always false today, deliberately — nothing in this codebase, this
 * environment, or this task sets SOCIAL_PUBLISHING_ENABLED=true (task's
 * own "Default OFF" / "production must not attempt actual publishing
 * until explicitly enabled" instruction). Flipping this on is a config
 * change, in code review, not something this task does — and even once on,
 * every platform still resolves to the unavailable/no-op publisher (see
 * src/social/publishing/registry.ts) until a real provider is registered,
 * so this flag alone can never cause an actual external post.
 *
 * When OFF: processDueSocialPosts() (src/social/publishing/outbox-service.ts)
 * returns immediately — no claim, no publisher lookup, no DB write of any
 * kind. Scheduled rows simply stay `scheduled`; admin review/approve/
 * reject/schedule continue to work exactly as before, since none of those
 * actions call this at all.
 */

interface SocialPublishingEnv {
  SOCIAL_PUBLISHING_ENABLED?: string;
  [key: string]: string | undefined;
}

export function isSocialPublishingEnabled(env: SocialPublishingEnv = process.env): boolean {
  return env.SOCIAL_PUBLISHING_ENABLED === "true";
}
