/**
 * Stuck-publishing recovery (task section 12) — automatic, run at the
 * start of every processDueSocialPosts() pass, before claiming new work.
 * A row a crashed/timed-out Worker left in `publishing` forever is moved
 * back to `failed`, going through the EXACT SAME retry-policy decision a
 * real publish failure would (src/social/publishing/retry-policy.ts) —
 * "only when safe according to attempt/idempotency policy" (task's own
 * words): treating a stuck claim as a failed attempt means it counts
 * against the same attempt cap a normal failure would, so a post whose
 * worker keeps crashing on it eventually stops being retried instead of
 * looping forever. The backoff delay before its next eligible attempt is
 * also the same policy — "avoid immediate re-publish loops" (task's own
 * words) is satisfied by that delay, not by any special-casing here.
 *
 * -----------------------------------------------------------------------------
 * Reconciliation boundary — read before changing
 * -----------------------------------------------------------------------------
 * See src/social/publishing/outbox-service.ts's own doc for the one
 * unavoidable edge case this — and every part of this outbox — cannot
 * close alone: the external platform accepting the post, then the process
 * crashing before Cheapskit's own DB is updated to `published`. Recovering
 * a stale row here treats it as a FAILURE and may schedule a retry; if the
 * original attempt actually succeeded externally, that retry risks a true
 * duplicate on the external platform (never in Cheapskit's own database —
 * this module still guarantees Cheapskit's own state reaches `published`
 * at most once). Closing that gap needs provider-side idempotency support
 * (src/social/publishing/idempotency.ts's key exists for exactly that,
 * once a real provider honors it) or a human reconciliation step — neither
 * exists yet, and this task does not pretend otherwise.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { STALE_PUBLISHING_THRESHOLD_MINUTES } from "./config";
import { decideRetry } from "./retry-policy";
import { isStalePublishing } from "./stale-detection";
import { publishFailure } from "@/social/publisher";

const RECOVERY_BATCH_SIZE = 10;

interface StalePublishingRow {
  id: string;
  attempt_count: number;
  publishing_started_at: string | null;
}

async function loadStalePublishingCandidates(): Promise<StalePublishingRow[]> {
  try {
    // status = 'publishing' is a tiny, transient set at any moment — a
    // plain filter + small limit is enough; social_posts_publishing_started_idx
    // (migration 0017) keeps it indexed regardless of table growth.
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .select("id, attempt_count, publishing_started_at")
      .eq("status", "publishing")
      .order("publishing_started_at", { ascending: true })
      .limit(RECOVERY_BATCH_SIZE);

    if (error) {
      console.error("[social-publishing] stale-recovery candidate query failed:", error.message);

      return [];
    }

    return (data ?? []) as StalePublishingRow[];
  } catch (error) {
    console.error("[social-publishing] stale-recovery candidate query threw:", error);

    return [];
  }
}

/**
 * Conditional UPDATE guarded on the exact `publishing_started_at` just
 * read — if the original (presumed-dead) worker actually finishes in the
 * gap between this read and this write, the guard matches zero rows and
 * this safely does nothing rather than overwriting a real, just-completed
 * outcome. Same optimistic-concurrency shape as
 * src/operations/imports/recovery.ts#recoverStuckRun.
 */
async function recoverOneStalePost(row: StalePublishingRow, now: Date): Promise<boolean> {
  const attemptCount = row.attempt_count;
  const stuckResult = publishFailure({
    retryable: true,
    providerErrorCode: "timeout",
    safeErrorSummary: "Publishing attempt did not complete — recovered as stale.",
  });
  const decision = decideRetry(stuckResult, attemptCount, now);

  try {
    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .update({
        status: "failed",
        publishing_started_at: null,
        publish_error_code: "timeout",
        last_error: stuckResult.safeErrorSummary,
        publish_next_attempt_at: decision.nextAttemptAt,
        updated_at: now.toISOString(),
      })
      .eq("id", row.id)
      .eq("status", "publishing")
      .eq("publishing_started_at", row.publishing_started_at)
      .select("id");

    if (error) {
      console.error("[social-publishing] stale-recovery update failed:", error.message);

      return false;
    }

    return (data ?? []).length > 0;
  } catch (error) {
    console.error("[social-publishing] stale-recovery update threw:", error);

    return false;
  }
}

/**
 * Recovers every currently-stale `publishing` row (bounded to
 * RECOVERY_BATCH_SIZE per call — this runs on every scheduler tick, so a
 * larger backlog is worked down over several ticks like everything else
 * in this outbox). Never throws. Records exactly one
 * `social_publishing_recovered` operational event per row actually
 * recovered (task section 13) — never for a row this check found not
 * actually stale, and never a duplicate event for a row that lost its own
 * optimistic-concurrency guard (the original worker won).
 */
export async function recoverStalePublishingPosts(now: Date = new Date()): Promise<void> {
  try {
    const candidates = await loadStalePublishingCandidates();

    for (const candidate of candidates) {
      if (!isStalePublishing({ status: "publishing", publishingStartedAt: candidate.publishing_started_at }, now)) {
        continue;
      }

      const recovered = await recoverOneStalePost(candidate, now);

      if (recovered) {
        await recordOperationalEvent({
          eventType: "social_publishing_recovered",
          summary: `Recovered a stale publishing social post (stuck longer than ${STALE_PUBLISHING_THRESHOLD_MINUTES} minutes).`,
          metadata: { postId: candidate.id },
        });
      }
    }
  } catch (error) {
    console.error("[social-publishing] stale-recovery pass threw unexpectedly:", error);
  }
}
