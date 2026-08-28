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
