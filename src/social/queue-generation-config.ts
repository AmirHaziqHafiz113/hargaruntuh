/**
 * Client-safe constants for the Social Publishing Queue's "Generate Social
 * Posts" feature — split out from queue-generation.ts specifically because
 * that module is `server-only` (it imports supabaseAdmin), while
 * GenerateSocialQueueButton.tsx (a "use client" component) needs these
 * values to render its count `<select>`. No database, no server-only
 * import — safe to import from either a client or server module.
 */

/** The small, fixed set of counts the admin action offers (task section 10). */
export const SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS = [1, 5, 10] as const;
export type SocialQueueGenerationCount = (typeof SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS)[number];

export function isSocialQueueGenerationCount(value: number): value is SocialQueueGenerationCount {
  return (SOCIAL_QUEUE_GENERATION_COUNT_OPTIONS as readonly number[]).includes(value);
}
