/**
 * Pure validation shared by the social admin actions
 * (src/lib/admin/social/actions.ts). No database.
 */

const UUID_PATTERN = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** Mirrors social_posts_caption_max_length in supabase/migrations/0013_social_post_queue.sql — kept in sync deliberately, not derived, since the database is the actual enforcement point and this is the pre-check that gives an admin a useful error before that constraint would ever fire. */
export const MAX_CAPTION_LENGTH = 2200;

export type CaptionEditResult = { ok: true; caption: string } | { ok: false; reason: string };

/**
 * Trims the submitted caption and validates it before it may be saved over
 * an existing draft/pending_review post. Never permits an empty caption —
 * "preserve factual responsibility with the admin" means there is always a
 * human-reviewed string here, never a blank placeholder silently approved
 * later.
 */
export function validateCaptionEdit(raw: string): CaptionEditResult {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { ok: false, reason: "Caption cannot be empty." };
  }

  if (trimmed.length > MAX_CAPTION_LENGTH) {
    return { ok: false, reason: `Caption must be ${MAX_CAPTION_LENGTH} characters or fewer.` };
  }

  return { ok: true, caption: trimmed };
}

/**
 * The two platforms the manual, free-form post composer supports
 * (/admin/social's "Create Manual Post" — TEXT ONLY, no image/carousel/video
 * yet, per that task's own explicit scope). Deliberately its own, narrower
 * union from `SocialPlatform` (src/social/types.ts) — the composer has no
 * caption-generation/templating logic for facebook/instagram/tiktok/telegram
 * to plug into, so those are simply not offered here.
 */
export const MANUAL_POST_PLATFORMS = ["x", "threads"] as const;
export type ManualPostPlatform = (typeof MANUAL_POST_PLATFORMS)[number];

export function isManualPostPlatform(value: string): value is ManualPostPlatform {
  return (MANUAL_POST_PLATFORMS as readonly string[]).includes(value);
}

/**
 * X's and Threads' own documented post-length limits — see
 * docs/social-publishing-setup.md. Shared by the server action
 * (src/lib/admin/social/actions.ts#createManualSocialPostAction, the real
 * enforcement point) AND the client composer's live character counter
 * (src/components/admin/social/ManualSocialPostComposer.tsx), so the two
 * can never drift out of sync with each other.
 */
export const MANUAL_POST_MAX_LENGTH: Record<ManualPostPlatform, number> = {
  x: 280,
  threads: 500,
};

const MANUAL_POST_PLATFORM_LABEL: Record<ManualPostPlatform, string> = {
  x: "X",
  threads: "Threads",
};

export type ManualPostTextResult = { ok: true; text: string } | { ok: false; reason: string };

/** Trims the submitted post text and validates it against the chosen platform's own length limit — never an empty post, never one that exceeds what that platform actually accepts. */
export function validateManualPostText(platform: ManualPostPlatform, raw: string): ManualPostTextResult {
  const trimmed = raw.trim();

  if (trimmed.length === 0) {
    return { ok: false, reason: "Post text cannot be empty." };
  }

  const maxLength = MANUAL_POST_MAX_LENGTH[platform];

  if (trimmed.length > maxLength) {
    return {
      ok: false,
      reason: `Post text must be ${maxLength} characters or fewer for ${MANUAL_POST_PLATFORM_LABEL[platform]}.`,
    };
  }

  return { ok: true, text: trimmed };
}
