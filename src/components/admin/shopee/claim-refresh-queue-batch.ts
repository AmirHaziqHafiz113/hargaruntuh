"use client";

/**
 * Client-side caller for POST /api/admin/shopee/refresh-queue ("FINAL SMALL
 * HARDENING" pass — claiming mutates database state, so this is a POST, not
 * a GET; a GET here would have let a browser/proxy/CDN cache or replay a
 * claim). A plain same-origin `fetch` from the already-authenticated admin
 * page; the browser sends the existing Supabase session cookie
 * automatically (`credentials: "same-origin"`, the default for a
 * same-origin request) — no new token, no header, nothing embedded in the
 * extension. Calling this endpoint CLAIMS the batch (queue_status: pending
 * -> claimed) — it is only ever invoked when the admin explicitly presses
 * "Start Refresh Queue" (see shopee-refresh-queue-controller.ts's `start`),
 * never on page load or on a timer (task section 14: "no every-second
 * Admin polling").
 *
 * Graceful degradation (task: "CHEAPSKIT PRODUCTION STABILITY HARDENING"
 * Part 2): the route can answer 200 with `status: "unavailable"` (e.g. the
 * refresh-queue table doesn't exist yet) — this is reported to the caller
 * as its own outcome, distinct from "nothing due right now" and from an
 * actual HTTP-level failure, so the Auto Refresh worker can show a clear
 * message and pause itself instead of silently doing nothing forever.
 */

export interface ClaimedRefreshQueueJob {
  queueId: string;
  listingId: string;
  productUrl: string | null;
  priority: string;
  reason: string;
  lastObservedAt: string | null;
}

export type ClaimShopeeRefreshQueueBatchResult =
  | { status: "ok"; jobs: ClaimedRefreshQueueJob[] }
  | { status: "unavailable"; reason?: string }
  | { status: "request_failed" };

export async function claimShopeeRefreshQueueBatch(batchSize: number): Promise<ClaimShopeeRefreshQueueBatchResult> {
  try {
    const response = await fetch(`/api/admin/shopee/refresh-queue?batchSize=${encodeURIComponent(String(batchSize))}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      return { status: "request_failed" };
    }

    const body = (await response.json()) as { status?: string; reason?: string; jobs?: ClaimedRefreshQueueJob[] };

    if (body.status === "unavailable") {
      return { status: "unavailable", reason: body.reason };
    }

    return { status: "ok", jobs: Array.isArray(body.jobs) ? body.jobs : [] };
  } catch (error) {
    console.error("[admin-shopee-refresh-queue] claim batch fetch threw:", error);

    return { status: "request_failed" };
  }
}
