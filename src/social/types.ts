/**
 * Shared contracts for the social-post engine — the foundation for turning a
 * qualifying deal into a reviewable social post candidate, and for admins to
 * move it through review/approval/scheduling. No actual external platform
 * publishing exists yet (see publisher.ts); this module only models the
 * DOMAIN.
 *
 * Pure types only — no database, no network. Safe to import anywhere, though
 * the DB-touching half of this engine (service.ts) is server-only.
 */

/**
 * Conceptual channel identifiers. `social_posts.platform` itself stays free
 * text at the database level (supabase/migrations/0002_platform_foundation.sql
 * deliberately leaves it unconstrained: "adding a network should not need a
 * migration") — this union is the set of channels THIS codebase currently
 * knows how to generate captions/eligibility for, not a database constraint.
 */
export const SOCIAL_PLATFORMS = ["facebook", "instagram", "tiktok", "telegram", "x", "threads"] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

export function isSocialPlatform(value: string): value is SocialPlatform {
  return (SOCIAL_PLATFORMS as readonly string[]).includes(value);
}

/**
 * Matches `social_posts_status_check` in
 * supabase/migrations/0013_social_post_queue.sql. `queued` is kept in the
 * database's allowed list for backward compatibility but is deliberately
 * excluded from this application-level union: nothing in this codebase ever
 * writes it (see that migration's own comment).
 */
export const SOCIAL_POST_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "scheduled",
  "publishing",
  "published",
  "rejected",
  "cancelled",
  "failed",
] as const;
export type SocialPostStatus = (typeof SOCIAL_POST_STATUSES)[number];

/** Matches `social_posts_generation_source_check` in supabase/migrations/0016_social_automation.sql. */
export const SOCIAL_GENERATION_SOURCES = ["manual", "automated"] as const;
export type SocialGenerationSource = (typeof SOCIAL_GENERATION_SOURCES)[number];

/** One row of `social_posts`, in application shape. */
export interface SocialPost {
  id: string;
  dealId: string;
  platform: string;
  status: SocialPostStatus;
  caption: string;
  destinationUrl: string | null;
  imageUrl: string | null;
  scheduledAt: string | null;
  publishedAt: string | null;
  externalPostId: string | null;
  attemptCount: number;
  lastError: string | null;
  contentVersion: number;
  /** 'manual' (an admin pressed "Generate Social Post") or 'automated' (src/social/automation/) — see migration 0016. */
  generationSource: SocialGenerationSource;
  /** deals.current_price/reference_price captured when this row's caption was generated — see src/social/automation/price-state.ts. Null for a row predating migration 0016. */
  sourceCurrentPrice: number | null;
  sourceReferencePrice: number | null;
  createdAt: string;
  updatedAt: string;
}
