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
 */

export interface ClaimedRefreshQueueJob {
  queueId: string;
  listingId: string;
  productUrl: string | null;
  priority: string;
  reason: string;
  lastObservedAt: string | null;
}

export async function claimShopeeRefreshQueueBatch(batchSize: number): Promise<ClaimedRefreshQueueJob[]> {
  try {
    const response = await fetch(`/api/admin/shopee/refresh-queue?batchSize=${encodeURIComponent(String(batchSize))}`, {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    });

    if (!response.ok) {
      return [];
    }

    const body = (await response.json()) as { jobs?: ClaimedRefreshQueueJob[] };

    return Array.isArray(body.jobs) ? body.jobs : [];
  } catch (error) {
    console.error("[admin-shopee-refresh-queue] claim batch fetch threw:", error);

    return [];
  }
}
