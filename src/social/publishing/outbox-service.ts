/**
 * The social publishing outbox — the one entry point
 * src/operations/scheduler/cloudflare-scheduled-handler.ts calls after
 * source ingestion work (task section 10). Provider-neutral: this file
 * knows nothing about X/Threads-specific HTTP details — it only knows the
 * SocialPublisher contract (src/social/publisher.ts) and calls whatever
 * getSocialPublisher() (src/social/publishing/registry.ts) resolves a
 * platform to.
 *
 * Flow (task section 2):
 *   scheduled/retry-due post found
 *     -> claim atomically (scheduled|failed -> publishing)
 *     -> resolve publisher (getSocialPublisher)
 *     -> publish
 *     -> success: publishing -> published
 *     -> failure: publishing -> failed, with publish_next_attempt_at per
 *        retry-policy.ts (or null if non-retryable / attempt cap reached)
 *
 * -----------------------------------------------------------------------------
 * The one edge case this cannot close alone — read before changing
 * -----------------------------------------------------------------------------
 * If the external platform accepts the post but this process crashes (or
 * the Worker is killed) BEFORE the "publishing -> published" write below
 * completes, the row is left in `publishing`. Cheapskit's OWN guarantee
 * still holds exactly as stated (task section 4): once a row genuinely
 * reaches `published` in Cheapskit's database, the atomic claim in
 * src/social/publishing/claim.ts guarantees no scheduler retry — normal or
 * stale-recovered — can ever reclaim or re-publish it. What this cannot
 * guarantee is the EXTERNAL platform's own state: stale-recovery
 * (src/social/publishing/stale-recovery.ts) treats that stuck row as a
 * failure and may schedule a retry, and if the original attempt actually
 * succeeded externally, that retry could produce a genuine second post on
 * the external platform. Closing this fully needs provider-side
 * idempotency (the idempotencyKey every publish call already receives —
 * src/social/publishing/idempotency.ts — exists so a provider that DOES
 * honor client-supplied idempotency closes this for free) or a manual
 * reconciliation step (not built — explicitly out of this task's scope).
 * This is documented, not solved, because it cannot be solved without
 * provider capabilities this codebase does not have yet.
 */

import "server-only";

import { recordOperationalEvent } from "@/operations/monitoring/record-event";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { PublishResult } from "@/social/publisher";

import { SOCIAL_PUBLISHING_BATCH_SIZE } from "./config";
import { claimSocialPostForPublishing } from "./claim";
import { loadDueSocialPostCandidates, type DueSocialPostCandidate } from "./due-posts";
import { isSocialPublishingEnabled } from "./feature-flag";
import { buildPublishIdempotencyKey } from "./idempotency";
import { getSocialPublisher } from "./registry";
import { decideRetry } from "./retry-policy";
import { recoverStalePublishingPosts } from "./stale-recovery";

async function markPublished(id: string, result: PublishResult, now: Date): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("social_posts")
      .update({
        status: "published",
        published_at: now.toISOString(),
        external_post_id: result.externalPostId,
        external_post_url: result.externalPostUrl,
        publishing_started_at: null,
        publish_error_code: null,
        last_error: null,
        publish_next_attempt_at: null,
        updated_at: now.toISOString(),
      })
      .eq("id", id)
      .eq("status", "publishing");

    if (error) {
      console.error("[social-publishing] mark-published update failed:", error.message);
    }
  } catch (error) {
    console.error("[social-publishing] mark-published update threw:", error);
  }
}

async function markFailed(id: string, result: PublishResult, nextAttemptAt: string | null, now: Date): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from("social_posts")
      .update({
        status: "failed",
        publishing_started_at: null,
        publish_error_code: result.providerErrorCode,
        last_error: result.safeErrorSummary,
        publish_next_attempt_at: nextAttemptAt,
        updated_at: now.toISOString(),
      })
      .eq("id", id)
      .eq("status", "publishing");

    if (error) {
      console.error("[social-publishing] mark-failed update failed:", error.message);
    }
  } catch (error) {
    console.error("[social-publishing] mark-failed update threw:", error);
  }
}

async function processOneCandidate(candidate: DueSocialPostCandidate, now: Date): Promise<void> {
  const claimOutcome = await claimSocialPostForPublishing({
    id: candidate.id,
    expectedStatus: candidate.status,
    expectedAttemptCount: candidate.attemptCount,
    now,
  });

  if (claimOutcome !== "claimed") {
    // "lost": another invocation already claimed it, or it moved on
    // (admin cancelled it, etc.) between the due-read and this claim —
    // not an error. "error": already logged inside claimSocialPostForPublishing.
    return;
  }

  const attemptCountAfterClaim = candidate.attemptCount + 1;
  const publisher = getSocialPublisher(candidate.platform);

  let result: PublishResult;

  if (!publisher) {
    // No fallback exists for this platform at all (not x/threads, nothing
    // registered) — fail closed rather than getting stuck `publishing`
    // forever with no publisher to ever resolve it.
    result = {
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: "unsupported_platform",
      safeErrorSummary: `No publisher is registered or available for platform "${candidate.platform}".`,
    };
  } else {
    try {
      result = await publisher.publish({
        id: candidate.id,
        platform: candidate.platform,
        caption: candidate.caption,
        destinationUrl: candidate.destinationUrl,
        imageUrl: candidate.imageUrl,
        idempotencyKey: buildPublishIdempotencyKey({
          postId: candidate.id,
          contentVersion: candidate.contentVersion,
          platform: candidate.platform,
        }),
      });
    } catch (error) {
      // A publisher is documented to never throw (SocialPublisher's own
      // contract) — this is defense-in-depth only, the same "don't fully
      // trust even a never-throws function" convention this codebase
      // applies elsewhere (e.g. run-source.ts around runIngestion()).
      console.error("[social-publishing] publisher.publish() threw unexpectedly:", error);
      result = {
        success: false,
        externalPostId: null,
        externalPostUrl: null,
        retryable: true,
        providerErrorCode: "network_error",
        safeErrorSummary: "Publisher threw an unexpected error.",
      };
    }
  }

  if (result.success) {
    await markPublished(candidate.id, result, now);

    return;
  }

  const retryDecision = decideRetry(result, attemptCountAfterClaim, now);

  await markFailed(candidate.id, result, retryDecision.nextAttemptAt, now);

  await recordOperationalEvent({
    eventType: "social_publish_failed",
    summary: `Publish failed for social post ${candidate.id} on ${candidate.platform}.`,
    metadata: {
      postId: candidate.id,
      platform: candidate.platform,
      providerErrorCode: result.providerErrorCode,
      attemptCount: attemptCountAfterClaim,
      willRetry: retryDecision.shouldRetry,
    },
  });
}

/**
 * The one entry point the scheduler calls. Never throws — every failure
 * mode (feature disabled, load failure, one candidate's own processing
 * throwing) degrades to "skip and move on", so this can never take down
 * the scheduler tick that calls it (task's own "one subsystem failure
 * must not prevent the others from running" requirement). Processes at
 * most SOCIAL_PUBLISHING_BATCH_SIZE posts, sequentially — deliberately
 * low-concurrency (task's own "sequential or low-concurrency execution"
 * instruction), never an unbounded loop.
 */
export async function processDueSocialPosts(now: Date = new Date()): Promise<void> {
  try {
    if (!isSocialPublishingEnabled()) {
      return;
    }

    await recoverStalePublishingPosts(now);

    const candidates = await loadDueSocialPostCandidates(now, SOCIAL_PUBLISHING_BATCH_SIZE);

    for (const candidate of candidates) {
      try {
        await processOneCandidate(candidate, now);
      } catch (error) {
        // One candidate's unexpected failure must never stop the rest of
        // this batch — same per-item isolation as
        // src/deals/evaluate.ts#evaluateDeals's per-listing try/catch.
        console.error(`[social-publishing] processing post ${candidate.id} threw unexpectedly:`, error);
      }
    }
  } catch (error) {
    console.error("[social-publishing] processDueSocialPosts threw unexpectedly:", error);
  }
}
