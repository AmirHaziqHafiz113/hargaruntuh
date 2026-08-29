/**
 * The single readiness boundary automatic social generation gates on —
 * mirrors src/alerts/delivery-config.ts's isPriceAlertDeliveryConfigured()
 * and src/security/turnstile/config.ts's isTurnstileConfigured() exactly:
 * checks for actual CONFIGURATION (an explicit "true" value — never the
 * mere absence of an error), not NODE_ENV alone, so a preview/staging
 * deploy that genuinely opts in behaves identically to production, and a
 * local dev box that has not opted in sees the same "disabled" state a
 * real production visitor's activity would produce.
 *
 * Always false today, deliberately — nothing in this codebase, this
 * environment, or this task sets AUTOMATIC_SOCIAL_GENERATION_ENABLED=true
 * (task's own "Automatic generation should remain disabled in production
 * initially" / "Do NOT set it true" instruction). Flipping this on is a
 * config change, in code review, not something this task does.
 *
 * Manual social generation (src/lib/admin/social/actions.ts's
 * generateSocialPostForDeal, via createSocialCandidatesForDeal) does not
 * call this at all — it is, and remains, entirely unaffected by this flag.
 */

interface AutoSocialEnv {
  AUTOMATIC_SOCIAL_GENERATION_ENABLED?: string;
  [key: string]: string | undefined;
}

export function isAutomaticSocialGenerationEnabled(env: AutoSocialEnv = process.env): boolean {
  return env.AUTOMATIC_SOCIAL_GENERATION_ENABLED === "true";
}
