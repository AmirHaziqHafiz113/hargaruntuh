/**
 * Pure stale-publishing detection — mirrors src/operations/imports/stale.ts's
 * isStaleImportRun() exactly (same "possibly abandoned, not definitely
 * crashed" framing), sized for a publish attempt instead of an import run.
 * No database, no side effects.
 */

import { STALE_PUBLISHING_THRESHOLD_MINUTES } from "./config";
import type { SocialPostStatus } from "@/social/types";

const STALE_PUBLISHING_THRESHOLD_MS = STALE_PUBLISHING_THRESHOLD_MINUTES * 60 * 1000;

export interface StalePublishingCheckInput {
  status: SocialPostStatus;
  /** Null for a post that has never been claimed, or predates this column. */
  publishingStartedAt: string | null;
}

/**
 * A post is stale only when it is currently `publishing` AND its claim
 * timestamp is older than STALE_PUBLISHING_THRESHOLD_MINUTES. Every other
 * status is never stale, no matter how old — this is specifically about a
 * claim that was never resolved to a terminal outcome, which only
 * `publishing` can be.
 */
export function isStalePublishing(input: StalePublishingCheckInput, now: Date = new Date()): boolean {
  if (input.status !== "publishing" || input.publishingStartedAt === null) {
    return false;
  }

  const startedMs = Date.parse(input.publishingStartedAt);

  if (!Number.isFinite(startedMs)) {
    return false;
  }

  return now.getTime() - startedMs > STALE_PUBLISHING_THRESHOLD_MS;
}
