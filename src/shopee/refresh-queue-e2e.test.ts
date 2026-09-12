import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * End-to-end regression (task: "FINALIZE SHOPEE REFRESH AUTOMATION",
 * section 11) — the highest-value single test for this whole feature:
 * proves the full DB-level lifecycle a real cron tick + browser refresh
 * actually drives, using the REAL enqueueDueShopeeRefreshes /
 * claimShopeeRefreshJobs / completeShopeeRefreshJob functions (never
 * reimplemented here) against one in-memory fake table.
 *
 *   listing last_observed > cadence
 *     -> enqueueDueShopeeRefreshes marks it "pending"
 *     -> claimShopeeRefreshJobs claims it (extension would process it here —
 *        that browser boundary is covered separately by
 *        shopee-refresh-queue-controller.test.ts's D/E and by
 *        src/shopee/analyze.test.ts's existing runShopeeDealPipeline
 *        completion-hook coverage, never faked away here)
 *     -> completeShopeeRefreshJob (the exact function
 *        runShopeeDealPipeline calls automatically on a successful
 *        observation) resets failure_count, sets last_completed_at, and
 *        recalculates next_refresh_at from the CURRENT policy
 *     -> the queue item is "idle" again, no longer due
 */
const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { enqueueDueShopeeRefreshes, claimShopeeRefreshJobs, completeShopeeRefreshJob, loadShopeeRefreshStatesByListingIds } from "./refresh-queue";
import { classifyListingFreshness } from "@/lib/admin/monitoring/freshness-rules";

const SHOPEE_MARKETPLACE_ID = "marketplace-shopee-id";
const LISTING_ID = "listing-e2e";

function chain(result: { data: unknown; error: unknown; count?: number }) {
  const builder: Record<string, unknown> = {};
  const methods = ["select", "eq", "neq", "in", "gte", "lt", "lte", "order", "limit", "update", "upsert", "insert", "maybeSingle"];

  for (const method of methods) {
    if (method === "maybeSingle") {
      builder[method] = vi.fn(async () => result);
      continue;
    }

    builder[method] = vi.fn(() => builder);
  }

  builder.then = (...args: Parameters<PromiseLike<typeof result>["then"]>) => Promise.resolve(result).then(...args);

  return builder;
}

/** Same in-memory `shopee_listing_refresh_state` stand-in used by refresh-queue.test.ts's stagger-persistence tests. */
function makeFakeRefreshStateTable() {
  const rows = new Map<string, Record<string, unknown>>();

  return {
    rows,
    handleFrom(): Record<string, unknown> {
      const builder: Record<string, unknown> = {};
      let selectedIds: string[] = [];
      let singleId: string | null = null;
      let pendingUpdate: Record<string, unknown> | null = null;
      let returningRequested = false;

      builder.select = vi.fn(() => {
        returningRequested = true;

        return builder;
      });
      builder.in = vi.fn((_col: string, ids: string[]) => {
        selectedIds = ids;

        return builder;
      });
      builder.eq = vi.fn((col: string, value: string) => {
        if (col === "listing_id") singleId = value;

        return builder;
      });
      builder.lt = vi.fn(() => builder);
      builder.order = vi.fn(() => builder);
      builder.limit = vi.fn(() => builder);
      builder.upsert = vi.fn((payload: Array<Record<string, unknown>>) => {
        for (const row of payload) {
          const existing = rows.get(row.listing_id as string) ?? {};

          rows.set(row.listing_id as string, { ...existing, ...row });
        }

        return { error: null };
      });
      builder.update = vi.fn((payload: Record<string, unknown>) => {
        pendingUpdate = payload;

        return builder;
      });
      builder.maybeSingle = vi.fn(async () => {
        const id = singleId;
        const row = id ? rows.get(id) : undefined;

        return { data: row ?? null, error: null };
      });
      builder.then = (...args: Parameters<PromiseLike<unknown>["then"]>) => {
        const ids = selectedIds.length > 0 ? selectedIds : singleId ? [singleId] : [];

        if (!pendingUpdate) {
          const data = ids.length > 0 ? ids.map((id) => rows.get(id)).filter(Boolean) : Array.from(rows.values());

          return Promise.resolve({ data, error: null }).then(...args);
        }

        const targetIds = ids.length > 0 ? ids : Array.from(rows.keys());

        for (const id of targetIds) {
          const existing = rows.get(id);

          if (existing) rows.set(id, { ...existing, ...pendingUpdate });
        }

        const updatedData = returningRequested ? targetIds.map((id) => rows.get(id)).filter(Boolean) : null;

        return Promise.resolve({ data: updatedData, error: null }).then(...args);
      };

      return builder;
    },
  };
}

describe("end-to-end: due -> enqueued -> claimed -> completed (task section 11)", () => {
  let fakeTable: ReturnType<typeof makeFakeRefreshStateTable>;

  beforeEach(() => {
    fakeTable = makeFakeRefreshStateTable();

    // Seeded as an existing, idle, OVERDUE row — "last observed > cadence"
    // (the scenario's own opening premise).
    fakeTable.rows.set(LISTING_ID, {
      listing_id: LISTING_ID,
      priority: "P2",
      refresh_reason: "NORMAL_ACTIVE",
      next_refresh_at: "2026-09-01T00:00:00.000Z", // long overdue
      queue_status: "idle",
      failure_count: 3, // proves completion resets this
    });

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return chain({ data: { id: SHOPEE_MARKETPLACE_ID }, error: null });
      if (table === "listings") {
        return chain({
          data: [{ id: LISTING_ID, last_seen_at: "2026-09-05T00:00:00.000Z", product_url: "https://shopee.com.my/product-e2e", product: { status: "active", name: "Widget" } }],
          error: null,
        });
      }
      if (table === "deals") return chain({ data: [], error: null }); // no active deal this tick
      if (table === "affiliate_clicks") return chain({ data: [{ listing_id: LISTING_ID, clicked_at: "2026-09-10T00:00:00.000Z" }], error: null });
      if (table === "shopee_listing_refresh_state") return fakeTable.handleFrom();

      return chain({ data: [], error: null });
    });
  });

  it("scheduler marks the overdue listing due, extension claims it, and a successful capture completes + reschedules it", async () => {
    const now = new Date("2026-09-12T12:00:00.000Z");

    // 1. Scheduler tick: due listing gets enqueued (idle -> pending).
    const enqueueResult = await enqueueDueShopeeRefreshes(now);

    expect(enqueueResult.status).toBe("ok");
    expect(enqueueResult.dueCount).toBe(1);
    expect(enqueueResult.enqueuedCount).toBe(1);
    expect(fakeTable.rows.get(LISTING_ID)?.queue_status).toBe("pending");

    // 2. Extension polls GET /api/admin/shopee/refresh-queue -> claims it
    // (pending -> claimed). The browser then actually captures the Shopee
    // page and runs it through the existing analyze/persist pipeline —
    // that boundary is covered by shopee-refresh-queue-controller.test.ts
    // (D/E) and src/shopee/analyze.test.ts, not re-simulated here.
    const claimResult = await claimShopeeRefreshJobs(10, now);

    expect(claimResult.status).toBe("ok");
    expect(claimResult.jobs).toHaveLength(1);
    expect(claimResult.jobs[0].listingId).toBe(LISTING_ID);
    expect(claimResult.jobs[0].productUrl).toBe("https://shopee.com.my/product-e2e");
    expect(fakeTable.rows.get(LISTING_ID)?.queue_status).toBe("claimed");

    // 3. The pipeline's own persistence succeeds -> runShopeeDealPipeline's
    // completion hook calls completeShopeeRefreshJob (the EXACT function,
    // not a stand-in) with the listing id it just persisted an
    // observation for.
    await completeShopeeRefreshJob(LISTING_ID, now);

    const finalRow = fakeTable.rows.get(LISTING_ID);

    expect(finalRow?.queue_status).toBe("idle");
    expect(finalRow?.failure_count).toBe(0);
    expect(finalRow?.last_completed_at).toBe(now.toISOString());
    // Recalculated from the CURRENT policy, not left at the old overdue
    // "2026-09-01" value — the item is no longer due immediately after
    // completing.
    expect(new Date(finalRow?.next_refresh_at as string).getTime()).toBeGreaterThan(now.getTime());

    // Product Freshness (task section 16): AdminFreshnessListingsTable only
    // ever shows a queue label (shopeeQueueLabel) when the listing's own
    // freshness status is MANUAL_REFRESH_REQUIRED (last_seen_at older than
    // the fresh threshold). A successful capture bumps last_seen_at to
    // "now" — the listing is FRESH again, so no "Refresh Due"/queue label
    // is shown at all any more (freshness-queries.ts's own gating logic).
    const freshnessAfterCapture = classifyListingFreshness(now.toISOString(), "shopee", now);

    expect(freshnessAfterCapture.status).not.toBe("MANUAL_REFRESH_REQUIRED");

    // The queue's OWN state (independent of listing freshness) also
    // correctly reads back as idle, not stuck mid-flight.
    const states = await loadShopeeRefreshStatesByListingIds([LISTING_ID]);

    expect(states.get(LISTING_ID)?.queueStatus).toBe("idle");
  });
});
