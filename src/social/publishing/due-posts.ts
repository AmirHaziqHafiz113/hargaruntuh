/**
 * Loads a bounded batch of due social posts for the outbox to process —
 * scheduled-due and retry-due, each its own small, indexed query (never
 * one hand-built OR/AND filter string), merged and capped in application
 * code. Mirrors the "two bounded queries, merge in JS" pattern already
 * used throughout this codebase's search/candidate code (e.g.
 * src/lib/admin/social/queries.ts) rather than a single fragile
 * PostgREST nested or()/and() filter string.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import type { SocialPlatform } from "@/social/types";

export interface DueSocialPostCandidate {
  id: string;
  platform: SocialPlatform;
  status: "scheduled" | "failed";
  caption: string;
  /** Null for a manual, admin-authored text post (deal_id is also null for those) — see mapRow's doc comment. */
  destinationUrl: string | null;
  imageUrl: string | null;
  contentVersion: number;
  attemptCount: number;
  scheduledAt: string | null;
  publishNextAttemptAt: string | null;
}

const SELECT =
  "id, platform, status, caption, destination_url, image_url, content_version, attempt_count, scheduled_at, publish_next_attempt_at";

interface RawDuePostRow {
  id: string;
  platform: string;
  status: string;
  caption: string;
  destination_url: string | null;
  image_url: string | null;
  content_version: number;
  attempt_count: number;
  scheduled_at: string | null;
  publish_next_attempt_at: string | null;
}

/**
 * `destination_url` has been a NULLABLE column since
 * supabase/migrations/0013_social_post_queue.sql ("Null is allowed" — see
 * that migration's own comment on `social_posts_destination_is_cheapskit`):
 * deal-generated posts always set it (needed to build their caption — see
 * src/social/service.ts), but a manual, admin-authored text post
 * (src/lib/admin/social/actions.ts#createManualSocialPostAction) always sets
 * it to null BY DESIGN — the caption is already the admin's final approved
 * text, with no separate link to attach. Neither publisher implementation
 * (X, Threads — see src/social/providers/*\/publisher.ts) reads
 * destinationUrl at all, so a null value here must never block publishing.
 *
 * The one thing that genuinely can't be published is a blank caption —
 * `social_posts_caption_not_blank` (migration 0013) already makes that
 * unreachable in practice, but this stays a defensive belt-and-suspenders
 * check (never trust a DB constraint as the only line of defense) rather
 * than handing a publisher empty content.
 */
function mapRow(row: RawDuePostRow, status: "scheduled" | "failed"): DueSocialPostCandidate | null {
  if (row.caption.trim().length === 0) {
    console.error(`[social-publishing] due post ${row.id} skipped:`, { reason: "missing_caption" });

    return null;
  }

  return {
    id: row.id,
    platform: row.platform as SocialPlatform,
    status,
    caption: row.caption,
    destinationUrl: row.destination_url,
    imageUrl: row.image_url,
    contentVersion: row.content_version,
    attemptCount: row.attempt_count,
    scheduledAt: row.scheduled_at,
    publishNextAttemptAt: row.publish_next_attempt_at,
  };
}

/** `social_posts_status_scheduled_idx (status, scheduled_at)` (migration 0002) serves this directly. */
async function loadScheduledDuePosts(nowIso: string, limit: number): Promise<DueSocialPostCandidate[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select(SELECT)
      .eq("status", "scheduled")
      .lte("scheduled_at", nowIso)
      .order("scheduled_at", { ascending: true })
      .limit(limit);

    if (error) {
      console.error("[social-publishing] scheduled-due query failed:", error.message);

      return [];
    }

    return ((data ?? []) as RawDuePostRow[])
      .map((row) => mapRow(row, "scheduled"))
      .filter((row): row is DueSocialPostCandidate => row !== null);
  } catch (error) {
    console.error("[social-publishing] scheduled-due query threw:", error);

    return [];
  }
}

/** `social_posts_retry_due_idx (publish_next_attempt_at) where publish_next_attempt_at is not null` (migration 0017) serves this directly. */
async function loadRetryDuePosts(nowIso: string, limit: number): Promise<DueSocialPostCandidate[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select(SELECT)
      .eq("status", "failed")
      .not("publish_next_attempt_at", "is", null)
      .lte("publish_next_attempt_at", nowIso)
      .order("publish_next_attempt_at", { ascending: true })
      .limit(limit);

    if (error) {
      console.error("[social-publishing] retry-due query failed:", error.message);

      return [];
    }

    return ((data ?? []) as RawDuePostRow[])
      .map((row) => mapRow(row, "failed"))
      .filter((row): row is DueSocialPostCandidate => row !== null);
  } catch (error) {
    console.error("[social-publishing] retry-due query threw:", error);

    return [];
  }
}

/**
 * Scheduled-due posts first, then retry-due — a documented, deliberate
 * priority (a post seeing its FIRST attempt slightly ahead of one being
 * automatically retried), not a claim about correctness either order
 * would lack. Capped at `limit` total regardless of how each source
 * query's own limit filled — the outbox's real batch bound (task's own
 * "bounded batch size" requirement) is this combined total, not either
 * source alone.
 */
export async function loadDueSocialPostCandidates(now: Date, limit: number): Promise<DueSocialPostCandidate[]> {
  if (limit <= 0) {
    return [];
  }

  const nowIso = now.toISOString();
  const [scheduledDue, retryDue] = await Promise.all([
    loadScheduledDuePosts(nowIso, limit),
    loadRetryDuePosts(nowIso, limit),
  ]);

  return [...scheduledDue, ...retryDue].slice(0, limit);
}
