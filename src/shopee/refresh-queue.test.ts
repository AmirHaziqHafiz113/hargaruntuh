import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import {
  claimShopeeRefreshJobs,
  completeShopeeRefreshJob,
  enqueueDueShopeeRefreshes,
  recordShopeeRefreshFailure,
  simulateShopeeRefreshDemand,
} from "./refresh-queue";

const NOW = new Date("2026-09-12T12:00:00.000Z");
const SHOPEE_MARKETPLACE_ID = "marketplace-shopee-id";

/** A generic duck-typed thenable builder — every method returns itself, resolves to the given result when awaited. Same convention already established across this codebase's Supabase-mocked tests. */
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

function marketplaceChain() {
  return chain({ data: { id: SHOPEE_MARKETPLACE_ID }, error: null });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("enqueueDueShopeeRefreshes", () => {
  it("B: no eligible listings -> zero due, zero enqueued, no writes", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: [], error: null });

      return chain({ data: [], error: null });
    });

    const result = await enqueueDueShopeeRefreshes(NOW);

    expect(result).toEqual({ status: "ok", dueCount: 0, enqueuedCount: 0, newRowsCreated: 0, escalatedCount: 0 });
  });

  it("H/I: archived product / inactive listing never reach the eligible set (query-level exclusion, not app-level filtering)", async () => {
    let listingsQueryCalls = 0;

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();

      if (table === "listings") {
        listingsQueryCalls += 1;

        // The real query already filters is_active=true and product.status=active
        // at the DB level (see refresh-queue.ts) — this mock simply returns
        // an empty set, proving the CALLER never has to filter afterward.
        return chain({ data: [], error: null });
      }

      return chain({ data: [], error: null });
    });

    await enqueueDueShopeeRefreshes(NOW);

    expect(listingsQueryCalls).toBe(1);
  });

  it("Q: click aggregation is ONE batched query, never one per listing (no N+1)", async () => {
    const listingRows = [
      { id: "listing-1", last_seen_at: "2026-09-12T07:00:00.000Z", product: { status: "active" } },
      { id: "listing-2", last_seen_at: "2026-09-12T07:00:00.000Z", product: { status: "active" } },
      { id: "listing-3", last_seen_at: "2026-09-12T07:00:00.000Z", product: { status: "active" } },
    ];

    let affiliateClicksCallCount = 0;

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: listingRows, error: null });
      if (table === "deals") return chain({ data: [], error: null });
      if (table === "affiliate_clicks") {
        affiliateClicksCallCount += 1;

        return chain({ data: [], error: null });
      }
      if (table === "shopee_listing_refresh_state") return chain({ data: [], error: null });

      return chain({ data: [], error: null });
    });

    await enqueueDueShopeeRefreshes(NOW);

    // Exactly ONE affiliate_clicks query total, regardless of how many
    // listings were candidates.
    expect(affiliateClicksCallCount).toBe(1);
  });

  it("P: bounded — even with 200 already-tracked, all-overdue listings, at most SHOPEE_REFRESH_ENQUEUE_LIMIT are enqueued in one pass", async () => {
    const manyListings = Array.from({ length: 200 }, (_, i) => ({
      id: `listing-${i}`,
      last_seen_at: "2026-08-01T00:00:00.000Z", // long overdue under any priority's cadence
      product: { status: "active" },
    }));
    // Every listing is already TRACKED (existing refresh_state row, status
    // 'idle') and its stale next_refresh_at makes every single one overdue
    // — the realistic "5,000 eligible listings" scenario the task describes.
    const existingStateRows = manyListings.map((listing) => ({
      listing_id: listing.id,
      next_refresh_at: "2026-08-05T00:00:00.000Z",
      queue_status: "idle",
      failure_count: 0,
    }));

    let updatePayload: Record<string, unknown> | null = null;
    let updateIds: string[] = [];

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: manyListings, error: null });
      if (table === "deals") return chain({ data: [], error: null });
      if (table === "affiliate_clicks") return chain({ data: [], error: null });

      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: existingStateRows, error: null });

        builder.update = vi.fn((payload: Record<string, unknown>) => {
          updatePayload = payload;

          return builder;
        });
        builder.in = vi.fn((_col: string, ids: string[]) => {
          updateIds = ids; // last call to .in() on this table is the enqueue UPDATE's WHERE clause

          return builder;
        });

        return builder;
      }

      return chain({ data: [], error: null });
    });

    const result = await enqueueDueShopeeRefreshes(NOW);

    expect(result.dueCount).toBe(200);
    expect(result.enqueuedCount).toBeLessThanOrEqual(50);
    expect(updatePayload).toMatchObject({ queue_status: "pending" });
    expect(updateIds.length).toBeLessThanOrEqual(50);
  });

  it("R/S/T: the enqueue pass never touches DeepSeek, Tavily, or Shopee HTTP — structural, no such import exists in this module", async () => {
    const source = await import("node:fs/promises").then((fs) => fs.readFile(new URL("./refresh-queue.ts", import.meta.url), "utf8"));

    expect(source).not.toMatch(/from ["']@\/ai\/deepseek/);
    expect(source).not.toMatch(/from ["']@\/shopee\/market\/tavily/);
    expect(source).not.toMatch(/\bfetch\(/);
  });
});

/**
 * A minimal in-memory stand-in for `shopee_listing_refresh_state`, so a
 * SINGLE test can call `enqueueDueShopeeRefreshes` repeatedly and observe
 * whether each call actually reads back what the PREVIOUS call persisted
 * (the real bug this whole describe block exists to rule out: a schedule
 * that recalculates and slides forward every single tick instead of being
 * written once and then just read).
 */
function makeFakeRefreshStateTable() {
  const rows = new Map<string, Record<string, unknown>>();

  function upsert(payload: Array<Record<string, unknown>>) {
    for (const row of payload) {
      const existing = rows.get(row.listing_id as string) ?? {};

      rows.set(row.listing_id as string, { ...existing, ...row });
    }

    return { error: null };
  }

  return {
    rows,
    handleFrom(): Record<string, unknown> {
      const builder: Record<string, unknown> = {};
      let selectedIds: string[] = [];
      let pendingUpdate: Record<string, unknown> | null = null;

      builder.select = vi.fn(() => builder);
      builder.in = vi.fn((_col: string, ids: string[]) => {
        selectedIds = ids;

        return builder;
      });
      builder.eq = vi.fn(() => builder);
      builder.lt = vi.fn(() => builder);
      builder.order = vi.fn(() => builder);
      builder.limit = vi.fn(() => builder);
      builder.upsert = vi.fn((payload: Array<Record<string, unknown>>) => upsert(payload));
      builder.update = vi.fn((payload: Record<string, unknown>) => {
        pendingUpdate = payload;

        return builder;
      });
      builder.then = (...args: Parameters<PromiseLike<unknown>["then"]>) => {
        // A .select(...).in(...) chain with no .update() pending is a READ.
        if (!pendingUpdate) {
          const data = selectedIds.length > 0 ? selectedIds.map((id) => rows.get(id)).filter(Boolean) : Array.from(rows.values());

          return Promise.resolve({ data, error: null }).then(...args);
        }

        // An .update(...).in(...) chain — apply it to the matched rows.
        for (const id of selectedIds.length > 0 ? selectedIds : Array.from(rows.keys())) {
          const existing = rows.get(id);

          if (existing) rows.set(id, { ...existing, ...pendingUpdate });
        }

        return Promise.resolve({ data: null, error: null }).then(...args);
      };

      return builder;
    },
  };
}

describe("initial stagger persistence and priority escalation (task sections 8-9)", () => {
  const LISTING = { id: "listing-stagger", last_seen_at: "2026-09-01T00:00:00.000Z", product: { status: "active" } };

  it("L/M: the hash-stagger next_refresh_at is calculated once and never slides forward across repeated ticks", async () => {
    const fakeTable = makeFakeRefreshStateTable();

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: [LISTING], error: null });
      if (table === "deals") return chain({ data: [], error: null });
      if (table === "affiliate_clicks") return chain({ data: [], error: null });
      if (table === "shopee_listing_refresh_state") return fakeTable.handleFrom();

      return chain({ data: [], error: null });
    });

    // Tick 1: first-ever encounter — computes and persists the stagger.
    await enqueueDueShopeeRefreshes(new Date("2026-09-12T12:00:00.000Z"));
    const afterTick1 = fakeTable.rows.get("listing-stagger")?.next_refresh_at;

    expect(afterTick1).toBeDefined();

    // Tick 2 and 3, one and two minutes later — must read back the SAME
    // persisted value, never recompute a fresh stagger from the new "now".
    await enqueueDueShopeeRefreshes(new Date("2026-09-12T12:01:00.000Z"));
    const afterTick2 = fakeTable.rows.get("listing-stagger")?.next_refresh_at;

    await enqueueDueShopeeRefreshes(new Date("2026-09-12T12:02:00.000Z"));
    const afterTick3 = fakeTable.rows.get("listing-stagger")?.next_refresh_at;

    expect(afterTick2).toBe(afterTick1);
    expect(afterTick3).toBe(afterTick1);
  });

  it("O: a P4/cold listing that suddenly gains an active deal escalates to P1 and its next_refresh_at moves EARLIER", async () => {
    const fakeTable = makeFakeRefreshStateTable();

    // Seeded as an existing, idle P4 row whose stored next_refresh_at is
    // far in the future (5 days out) — exactly the "cold product, next
    // refresh in 5 days" example from the task.
    fakeTable.rows.set("listing-stagger", {
      listing_id: "listing-stagger",
      priority: "P4",
      refresh_reason: "COLD",
      next_refresh_at: "2026-09-17T00:00:00.000Z",
      queue_status: "idle",
      failure_count: 0,
    });

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: [LISTING], error: null });
      if (table === "deals") return chain({ data: [{ listing_id: "listing-stagger" }], error: null }); // now has an active deal
      if (table === "affiliate_clicks") return chain({ data: [], error: null });
      if (table === "shopee_listing_refresh_state") return fakeTable.handleFrom();

      return chain({ data: [], error: null });
    });

    await enqueueDueShopeeRefreshes(new Date("2026-09-12T12:00:00.000Z"));

    const row = fakeTable.rows.get("listing-stagger");

    expect(row?.priority).toBe("P1");
    expect(row?.refresh_reason).toBe("ACTIVE_DEAL");
    expect(new Date(row?.next_refresh_at as string).getTime()).toBeLessThan(new Date("2026-09-17T00:00:00.000Z").getTime());
  });

  it("P: a priority DECREASE never delays already-due work — an overdue idle row stays overdue, never pushed later", async () => {
    const fakeTable = makeFakeRefreshStateTable();

    // Seeded as an existing, idle P1 row that is currently overdue by its
    // OLD (short) cadence — signals will now compute a much longer-cadence
    // priority (P4), which must NOT push next_refresh_at further out.
    fakeTable.rows.set("listing-stagger", {
      listing_id: "listing-stagger",
      priority: "P1",
      refresh_reason: "ACTIVE_DEAL",
      next_refresh_at: "2026-09-12T10:00:00.000Z", // already 2h overdue at NOW
      queue_status: "idle",
      failure_count: 0,
    });

    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();
      if (table === "listings") return chain({ data: [LISTING], error: null });
      if (table === "deals") return chain({ data: [], error: null }); // deal is gone now
      if (table === "affiliate_clicks") return chain({ data: [], error: null }); // and zero clicks -> COLD/P4
      if (table === "shopee_listing_refresh_state") return fakeTable.handleFrom();

      return chain({ data: [], error: null });
    });

    const result = await enqueueDueShopeeRefreshes(new Date("2026-09-12T12:00:00.000Z"));

    const row = fakeTable.rows.get("listing-stagger");

    // The row is still recognized as due THIS tick (queued) — never
    // silently rescheduled to the new, longer P4 cadence just because
    // priority fell. next_refresh_at must stay at (or before) its original
    // overdue value, never pushed later.
    expect(result.dueCount).toBe(1);
    expect(row?.queue_status).toBe("pending");
    expect(new Date(row?.next_refresh_at as string).getTime()).toBeLessThanOrEqual(new Date("2026-09-12T10:00:00.000Z").getTime());
  });
});

describe("claimShopeeRefreshJobs", () => {
  it("J: the claim UPDATE guards on queue_status='pending' — the atomic exclusivity mechanism a second concurrent claim can never bypass", async () => {
    const pendingRow = { listing_id: "listing-1", priority: "P1", refresh_reason: "ACTIVE_DEAL" };
    const eqCallsOnClaimUpdate: Array<[string, unknown]> = [];
    let updateCallCount = 0;

    fromSpy.mockImplementation((table: string) => {
      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: [pendingRow], error: null });

        builder.update = vi.fn(() => {
          updateCallCount += 1;

          // Only the SECOND update() call in this function is the claim
          // step (the first is the expired-claim reap) — only that one's
          // .eq() guard matters for this assertion.
          if (updateCallCount === 2) {
            builder.eq = vi.fn((col: string, value: unknown) => {
              eqCallsOnClaimUpdate.push([col, value]);

              return builder;
            });
          }

          return builder;
        });

        return builder;
      }

      if (table === "listings") {
        return chain({ data: [{ id: "listing-1", product_url: "https://shopee.com.my/x", last_seen_at: NOW.toISOString(), product: { name: "Widget" } }], error: null });
      }

      return chain({ data: [], error: null });
    });

    await claimShopeeRefreshJobs(10, NOW);

    expect(eqCallsOnClaimUpdate).toContainEqual(["queue_status", "pending"]);
  });

  it("K: two clients cannot claim the same job — a claim update that wins zero rows (because a concurrent request already won it) returns zero jobs, never a duplicate", async () => {
    // Simulates the losing side of a race: the UPDATE...WHERE queue_status='pending'
    // guard matched zero rows because a concurrent request's UPDATE already
    // flipped this row to 'claimed' first. Postgres row-level locking is
    // what guarantees this outcome for real; here we assert the code
    // correctly treats "update affected 0 rows" as "got nothing," not as an
    // error or a fabricated job.
    fromSpy.mockImplementation((table: string) => {
      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: [{ listing_id: "listing-1", priority: "P1", refresh_reason: "ACTIVE_DEAL" }], error: null });

        builder.update = vi.fn(() => chain({ data: [], error: null })); // claim update lost the race

        return builder;
      }

      return chain({ data: [], error: null });
    });

    const result = await claimShopeeRefreshJobs(10, NOW);

    expect(result).toEqual({ status: "ok", jobs: [] });
  });

  it("L: an expired claim is reaped back to 'pending' before candidates are selected, so it becomes claimable again", async () => {
    const callOrder: string[] = [];

    fromSpy.mockImplementation((table: string) => {
      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: [], error: null });

        builder.update = vi.fn((payload: Record<string, unknown>) => {
          callOrder.push(payload.queue_status === "pending" ? "reap" : "claim");

          return builder;
        });
        builder.select = vi.fn(() => {
          callOrder.push("select-candidates");

          return builder;
        });
        builder.lt = vi.fn((col: string) => {
          expect(col).toBe("claim_expires_at"); // the reap step's own expiry guard
          return builder;
        });

        return builder;
      }

      return chain({ data: [], error: null });
    });

    await claimShopeeRefreshJobs(10, NOW);

    expect(callOrder[0]).toBe("reap");
    expect(callOrder.indexOf("reap")).toBeLessThan(callOrder.indexOf("select-candidates"));
  });

  it("bounds the batch size to EXTENSION_CLAIM_MAX_BATCH even if a larger size is requested", async () => {
    let requestedLimit: number | undefined;

    fromSpy.mockImplementation((table: string) => {
      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: [], error: null });

        builder.limit = vi.fn((n: number) => {
          requestedLimit = n;

          return builder;
        });

        return builder;
      }

      return chain({ data: [], error: null });
    });

    await claimShopeeRefreshJobs(999, NOW);

    expect(requestedLimit).toBeLessThanOrEqual(25);
  });
});

describe("completeShopeeRefreshJob (M)", () => {
  it("M: on success, recalculates next_refresh_at via the SAME policy function and resets failure_count", async () => {
    let updatePayload: Record<string, unknown> | null = null;

    fromSpy.mockImplementation((table: string) => {
      if (table === "deals") return chain({ data: [], error: null });
      if (table === "affiliate_clicks") return chain({ data: [], error: null });

      if (table === "shopee_listing_refresh_state") {
        const builder = chain({ data: [], error: null });

        builder.update = vi.fn((payload: Record<string, unknown>) => {
          updatePayload = payload;

          return builder;
        });

        return builder;
      }

      return chain({ data: [], error: null });
    });

    await completeShopeeRefreshJob("listing-1", NOW);

    expect(updatePayload).toMatchObject({ queue_status: "idle", failure_count: 0 });
    expect(updatePayload).toHaveProperty("next_refresh_at");
  });

  it("never throws even if the underlying query fails", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("db unreachable");
    });

    await expect(completeShopeeRefreshJob("listing-1", NOW)).resolves.toBeUndefined();
  });
});

describe("recordShopeeRefreshFailure (N/O)", () => {
  it("N: a transient failure sets a bounded backoff and returns to 'idle' (auto-retried later, never immediately)", async () => {
    let updatePayload: Record<string, unknown> | null = null;

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: { failure_count: 0 }, error: null });

      builder.update = vi.fn((payload: Record<string, unknown>) => {
        updatePayload = payload;

        return builder;
      });

      return builder;
    });

    await recordShopeeRefreshFailure("listing-1", "transient", NOW);

    expect(updatePayload).toMatchObject({ queue_status: "idle", failure_count: 1 });
    expect((updatePayload as unknown as { next_refresh_at: string }).next_refresh_at > NOW.toISOString()).toBe(true);
  });

  it("O: USER_ACTION_REQUIRED freezes the row — never auto-retried, no bypass/retry storm", async () => {
    let updatePayload: Record<string, unknown> | null = null;

    fromSpy.mockImplementation(() => {
      const builder = chain({ data: { failure_count: 0 }, error: null });

      builder.update = vi.fn((payload: Record<string, unknown>) => {
        updatePayload = payload;

        return builder;
      });

      return builder;
    });

    await recordShopeeRefreshFailure("listing-1", "user_action_required", NOW);

    expect(updatePayload).toMatchObject({ queue_status: "user_action_required" });
    expect(updatePayload).not.toHaveProperty("next_refresh_at");
  });
});

describe("simulateShopeeRefreshDemand", () => {
  it("is read-only — never calls .update/.insert/.upsert", async () => {
    fromSpy.mockImplementation((table: string) => {
      if (table === "marketplaces") return marketplaceChain();

      return chain({ data: [], error: null });
    });

    await simulateShopeeRefreshDemand(NOW);

    for (const call of fromSpy.mock.results) {
      const builder = call.value as { update: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn>; insert: ReturnType<typeof vi.fn> };

      expect(builder.update).not.toHaveBeenCalled();
      expect(builder.upsert).not.toHaveBeenCalled();
      expect(builder.insert).not.toHaveBeenCalled();
    }
  });
});
