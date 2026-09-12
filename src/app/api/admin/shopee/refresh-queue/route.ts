/**
 * POST /api/admin/shopee/refresh-queue — the extension-consumption CLAIM
 * endpoint for the Shopee Priority Refresh Scheduler (task section 9).
 *
 * Hardening pass ("FINAL SMALL HARDENING"): this was originally a GET.
 * Claiming a batch MUTATES database state (queue_status: pending ->
 * claimed) — a GET must never do that (browsers/proxies/CDNs are free to
 * cache, prefetch, or replay a GET, which would silently hand out or lose
 * claimed work). It is now POST-only; GET is not implemented on this route
 * at all — the Admin UI already gets its read-only queue display data
 * through a separate server-side query (loadShopeeRefreshQueueView,
 * src/lib/admin/shopee/refresh-queue-view.ts), so no read variant of this
 * route was ever needed.
 *
 * Auth: this project's EXISTING admin auth (requireAdmin(), the same
 * Supabase-session-cookie gate every other /api/admin/* route already
 * uses) — no new auth system was invented, per the task's explicit
 * instruction. The Shopee capture extension itself has zero network
 * capability (confirmed by auditing tools/shopee-capture-extension/
 * background.js — no fetch() anywhere) and no way to hold Cheapskit auth
 * independently of a live, logged-in admin tab. So this route is called
 * from the already-authenticated admin page's own browser context (fetch
 * from client code running on /admin/sources/shopee, which already carries
 * the admin's session cookie), which then relays the batch to the
 * extension through the existing capture bridge — this route never talks
 * to the extension directly.
 *
 * Cache safety: `dynamic = "force-dynamic"` plus an explicit
 * `Cache-Control: no-store` response header — a claimed batch must never
 * be served again from a cache; every claim is a genuine, fresh mutation.
 *
 * Cost (task section 20): DB reads + one small batched DB write. Zero
 * DeepSeek calls, zero Tavily calls, zero Shopee HTTP requests — this
 * route only decides/claims WHAT to refresh; the actual Shopee page fetch
 * happens later, inside the browser extension's own tab, entirely outside
 * this request.
 *
 * Response shape deliberately excludes anything not needed to drive a
 * browser-extension capture: no affiliate secrets, no Supabase keys, no
 * internal AI/DealJudge output, no customer/user data.
 */

import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

import { requireAdmin } from "@/lib/auth/admin";
import { EXTENSION_CLAIM_DEFAULT_BATCH, EXTENSION_CLAIM_MAX_BATCH } from "@/config/shopee-refresh-policy";
import { claimShopeeRefreshJobs } from "@/shopee/refresh-queue";

export const dynamic = "force-dynamic";

interface RefreshQueueJobResponse {
  queueId: string;
  listingId: string;
  productUrl: string | null;
  priority: string;
  reason: string;
  lastObservedAt: string | null;
}

function parseBatchSize(request: NextRequest): number {
  const raw = request.nextUrl.searchParams.get("batchSize");
  const parsed = raw ? Number.parseInt(raw, 10) : EXTENSION_CLAIM_DEFAULT_BATCH;

  if (!Number.isFinite(parsed) || parsed <= 0) {
    return EXTENSION_CLAIM_DEFAULT_BATCH;
  }

  return Math.min(parsed, EXTENSION_CLAIM_MAX_BATCH);
}

function noStoreJson(body: unknown): NextResponse {
  const response = NextResponse.json(body);

  // Belt-and-braces alongside `dynamic = "force-dynamic"` — an explicit
  // header survives even if this route is ever fronted by something that
  // only respects HTTP cache semantics, not Next.js route config.
  response.headers.set("Cache-Control", "no-store");

  return response;
}

export async function POST(request: NextRequest) {
  await requireAdmin();

  const batchSize = parseBatchSize(request);
  const result = await claimShopeeRefreshJobs(batchSize, new Date());

  // Graceful degradation (task Part 2): a missing/unreachable
  // shopee_listing_refresh_state table returns a STRUCTURED, still-200
  // response the browser worker can recognize and pause on — never an
  // unexplained 500/503. See claimShopeeRefreshJobs's own doc — this
  // function itself never throws.
  if (result.status === "unavailable") {
    return noStoreJson({ status: "unavailable", reason: result.reason, jobs: [] });
  }

  const body: { status: "ok"; jobs: RefreshQueueJobResponse[] } = {
    status: "ok",
    jobs: result.jobs.map((job) => ({
      // One-row-per-listing design (task section 6): there is no separate
      // job-id concept, so the listing id itself IS the queue id.
      queueId: job.listingId,
      listingId: job.listingId,
      productUrl: job.productUrl,
      priority: job.priority,
      reason: job.reason,
      lastObservedAt: job.lastObservedAt,
    })),
  };

  return noStoreJson(body);
}
