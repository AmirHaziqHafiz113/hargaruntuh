/**
 * previewDueSocialPosts() (task section 16) — read-only preview of what
 * processDueSocialPosts() (src/social/publishing/outbox-service.ts) WOULD
 * do right now, without ever claiming, publishing, or writing anything.
 * Safe to call regardless of the feature gate (src/social/publishing/feature-flag.ts)
 * — it reports whether publishing is enabled as part of the "reason" a
 * post would or would not be processed, it never itself gates on it.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import type { SocialPlatform } from "@/social/types";

import { SOCIAL_PUBLISHING_BATCH_SIZE } from "./config";
import { isSocialPublishingEnabled } from "./feature-flag";
import { getSocialPublisher } from "./registry";

export interface DueSocialPostPreviewRow {
  postId: string;
  platform: SocialPlatform;
  scheduledAt: string | null;
  attemptCount: number;
  /** True when this row's own state (status + timestamp) makes it due right now — independent of the feature gate or publisher availability. */
  ready: boolean;
  publisherConfigured: boolean;
  wouldProcess: boolean;
  reason: string;
}

export type PreviewDueSocialPostsResult = { status: "ok"; rows: DueSocialPostPreviewRow[] } | { status: "error" };

interface RawPreviewRow {
  id: string;
  platform: string;
  status: string;
  scheduled_at: string | null;
  publish_next_attempt_at: string | null;
  attempt_count: number;
}

const SELECT = "id, platform, status, scheduled_at, publish_next_attempt_at, attempt_count";

async function loadCandidateRows(nowIso: string, limit: number): Promise<RawPreviewRow[] | null> {
  try {
    const [scheduled, retryDue] = await Promise.all([
      supabaseAdmin.from("social_posts").select(SELECT).eq("status", "scheduled").lte("scheduled_at", nowIso).limit(limit),
      supabaseAdmin
        .from("social_posts")
        .select(SELECT)
        .eq("status", "failed")
        .not("publish_next_attempt_at", "is", null)
        .lte("publish_next_attempt_at", nowIso)
        .limit(limit),
    ]);

    if (scheduled.error) {
      console.error("[social-publishing] dry-run scheduled query failed:", scheduled.error.message);

      return null;
    }

    if (retryDue.error) {
      console.error("[social-publishing] dry-run retry-due query failed:", retryDue.error.message);

      return null;
    }

    return [...((scheduled.data ?? []) as RawPreviewRow[]), ...((retryDue.data ?? []) as RawPreviewRow[])];
  } catch (error) {
    console.error("[social-publishing] dry-run candidate query threw:", error);

    return null;
  }
}

/**
 * Read-only. NO writes of any kind: no claim, no status change, no
 * publisher call. Reports, for each currently due-by-timestamp row,
 * whether it would actually be processed right now and why not when it
 * wouldn't — the feature gate being off, or no publisher being available
 * for its platform, are both reported here without ever attempting either.
 */
export async function previewDueSocialPosts(now: Date = new Date(), limit = SOCIAL_PUBLISHING_BATCH_SIZE): Promise<PreviewDueSocialPostsResult> {
  const nowIso = now.toISOString();
  const rows = await loadCandidateRows(nowIso, limit);

  if (rows === null) {
    return { status: "error" };
  }

  const publishingEnabled = isSocialPublishingEnabled();

  const preview: DueSocialPostPreviewRow[] = rows.slice(0, limit).map((row) => {
    const platform = row.platform as SocialPlatform;
    const publisherConfigured = getSocialPublisher(platform) !== undefined;
    const ready = true; // every row here already passed the due-by-timestamp query above.

    let reason: string;
    let wouldProcess: boolean;

    if (!publishingEnabled) {
      wouldProcess = false;
      reason = "Automatic social publishing is disabled (isSocialPublishingEnabled() is false).";
    } else if (!publisherConfigured) {
      wouldProcess = false;
      reason = `No real or fallback publisher is available for platform "${platform}".`;
    } else {
      wouldProcess = true;
      reason = "Due now and a publisher is available.";
    }

    return {
      postId: row.id,
      platform,
      scheduledAt: row.scheduled_at,
      attemptCount: row.attempt_count,
      ready,
      publisherConfigured,
      wouldProcess,
      reason,
    };
  });

  return { status: "ok", rows: preview };
}
