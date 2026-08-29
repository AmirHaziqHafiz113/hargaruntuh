/**
 * Atomic claiming — prevents duplicate publishing across overlapping
 * scheduler invocations, Worker retries, or multiple Worker instances
 * (task section 3). Same pattern as
 * src/operations/scheduler/claim.ts#claimSourceSchedule: a single
 * conditional UPDATE guarded on the id PLUS every field the caller's due
 * decision relied on (`status`, `attempt_count`) — if either changed since
 * the read (another invocation already claimed it, or an admin acted on
 * it), the update matches zero rows and this safely reports "lost"
 * instead of overwriting state that has since moved on. Database state is
 * the coordinator — no in-memory lock, no external lock service (task's
 * own "never rely only on in-memory locks" instruction).
 *
 * Reuses interpretClaimRows (src/operations/scheduler/claim-policy.ts)
 * directly for the claimed/lost interpretation — the exact same "zero
 * rows matched = lost" rule, no need for a second copy.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import { interpretClaimRows } from "@/operations/scheduler/claim-policy";
import type { SocialPostStatus } from "@/social/types";

export type ClaimSocialPostOutcome = "claimed" | "lost" | "error";

export interface ClaimSocialPostInput {
  id: string;
  /** The status read as due — 'scheduled' (first attempt) or 'failed' (automatic retry). Part of the optimistic-concurrency guard. */
  expectedStatus: Extract<SocialPostStatus, "scheduled" | "failed">;
  /** The attempt_count value read alongside expectedStatus — also part of the guard, so a concurrent claim (which would have already bumped it) loses this one. */
  expectedAttemptCount: number;
  now: Date;
}

/**
 * On success, moves status -> 'publishing', stamps publishing_started_at
 * and publish_last_attempt_at, and increments attempt_count by exactly
 * one from the expected value (never a raw SQL `+1` expression — the
 * Supabase client's `.update()` only accepts literal new values, so the
 * new count is computed from the already-read `expectedAttemptCount`,
 * with THAT exact prior value also part of the guard).
 */
export async function claimSocialPostForPublishing(input: ClaimSocialPostInput): Promise<ClaimSocialPostOutcome> {
  try {
    const nowIso = input.now.toISOString();

    const { data, error } = await supabaseAdmin
      .from("social_posts")
      .update({
        status: "publishing",
        publishing_started_at: nowIso,
        publish_last_attempt_at: nowIso,
        attempt_count: input.expectedAttemptCount + 1,
      })
      .eq("id", input.id)
      .eq("status", input.expectedStatus)
      .eq("attempt_count", input.expectedAttemptCount)
      .select("id");

    if (error) {
      console.error("[social-publishing] claim update failed:", error.message);

      return "error";
    }

    return interpretClaimRows(data);
  } catch (error) {
    console.error("[social-publishing] claim update threw:", error);

    return "error";
  }
}
