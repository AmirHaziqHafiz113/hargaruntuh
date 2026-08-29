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
  destinationUrl: string;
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
 * `destination_url` is NOT NULL for every row this application itself
 * writes (src/social/service.ts always sets it) — a row somehow missing
 * it is skipped rather than handed to a publisher with an empty
 * destination, which the publish would have no safe way to use.
 */
function mapRow(row: RawDuePostRow, status: "scheduled" | "failed"): DueSocialPostCandidate | null {
  if (row.destination_url === null) {
    console.error(`[social-publishing] due post ${row.id} has no destination_url — skipped.`);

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
