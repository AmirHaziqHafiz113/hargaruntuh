import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { buildMarketingPlan } from "@/marketing/plan";
import { dealRowToFacts } from "@/marketing/facts-loader";
import { extractShopeeProductIdentity } from "@/shopee/product-identity";

import { dealQueryKeys, reconcileDealSnapshots, RECONCILE_CANDIDATE_PRODUCTS, RECONCILE_DEAL_FETCH, RECONCILE_INLINE_BATCH, RECONCILE_MAINTENANCE_BATCH, RECONCILE_OBSERVATION_FETCH } from "./reconcile";
import { buildQueryKey } from "./query-key";
import type { ReconcilableDeal } from "./reconcile-repository";
import type { StoredObservation } from "./repository";
import { deriveStage11Proof } from "./proof-status";
import { readSnapshot } from "./snapshot";
import { dailySeries, daysAgo, NOW } from "./test-helpers";

const TITLE = "Anker PowerCore 20000mAh Power Bank";
const KEY = buildQueryKey(extractShopeeProductIdentity(TITLE))!;

const deal = (overrides: Partial<ReconcilableDeal> = {}): ReconcilableDeal => ({
  dealId: "deal-1", status: "active", updatedAt: "2026-10-20T10:00:00.000Z", currentPrice: 90, reason: { source: "x" }, listingId: "l1", listingTitle: TITLE,
  sellerOriginalPrice: null, productId: "p1", productName: TITLE, productBrand: "Anker", ...overrides,
});

const observation = (host: string, price: number, overrides: Partial<StoredObservation> = {}): StoredObservation => ({
  id: Math.floor(Math.random() * 1e9), queryKey: KEY, productId: "p1", listingId: null, merchantName: host, hostname: host, sourceType: "ESTABLISHED_RETAILER", productTitle: TITLE, price,
  url: `https://${host}/p`, availability: "in_stock", identityConfidence: "HIGH", variantSafety: "exact_variant", observedAt: daysAgo(1), isOfficialRrp: false, evidenceSource: "retail_acquisition", expiresAt: daysAgo(-30), ...overrides,
});

function fakeRepo(deals: ReconcilableDeal[], stored: StoredObservation[]) {
  const calls = { writes: [] as Array<{ dealId: string; snapshot: unknown }>, historyReads: 0, dealQueries: [] as Array<{ limit: number; productIds: readonly string[]; missingSnapshotOnly?: boolean }>, observationLimits: [] as number[] };
  const repo = {
    loadRecentlyObservedProductIds: vi.fn(async () => [...new Set(stored.map((o) => o.productId).filter((id): id is string => id !== null))]),
    loadReconcilableDeals: vi.fn(async (options: { limit: number; productIds: readonly string[]; missingSnapshotOnly?: boolean }) => {
      calls.dealQueries.push(options);

      return deals
        .filter((d) => d.status === "active" && options.productIds.includes(d.productId) && (!options.missingSnapshotOnly || !("priceIntelligence" in d.reason)))
        .slice(0, options.limit);
    }),
    loadObservationsForProducts: vi.fn(async (productIds: readonly string[], _now: Date, limit: number) => {
      calls.observationLimits.push(limit);

      return stored.filter((o) => o.productId !== null && productIds.includes(o.productId)).slice(0, limit);
    }),
    loadListingPricePoints: vi.fn(async () => {
      calls.historyReads += 1;

      return dailySeries(60, () => 120);
    }),
    writeDealSnapshot: vi.fn(async (target: Pick<ReconcilableDeal, "dealId" | "updatedAt" | "reason">, snapshot: unknown) => {
      calls.writes.push({ dealId: target.dealId, snapshot });
      const live = deals.find((d) => d.dealId === target.dealId)!;

      live.reason = { ...live.reason, priceIntelligence: snapshot as never };
      live.updatedAt = "2026-10-20T12:00:01.000Z";

      return "written" as const;
    }),
  };

  return { repo, calls };
}

const run = (deals: ReconcilableDeal[], stored: StoredObservation[], extra: Partial<Parameters<typeof reconcileDealSnapshots>[0]> = {}) => {
  const { repo, calls } = fakeRepo(deals, stored);

  return { calls, repo, promise: reconcileDealSnapshots({ now: NOW, repo, ...extra }) };
};

afterEach(() => vi.restoreAllMocks());

describe("deal-snapshot reconciliation (stored observations -> existing fusion -> deal snapshot)", () => {
  it("observations exist but no active deal: nothing is written or created, and the state is explicit", async () => {
    const { calls, promise } = run([], [observation("a.my", 100), observation("b.my", 104)]);

    expect(await promise).toMatchObject({ status: "ok", scanned: 0, matched: 0, updated: 0 });
    expect(calls.writes).toEqual([]);
  });

  it("observation + matching active deal: the EXISTING fusion produces a snapshot that Stage 12 can read", async () => {
    const deals = [deal()];
    const { calls, promise } = run(deals, [observation("a.my", 100), observation("b.my", 104)]);
    const result = await promise;

    expect(result).toMatchObject({ matched: 1, updated: 1 });
    expect(calls.writes).toHaveLength(1);

    const snapshot = readSnapshot(deals[0].reason);

    expect(snapshot).not.toBeNull();
    expect(snapshot!.marketObservationCount).toBeGreaterThan(0);
    expect(snapshot!.marketRetailerCount).toBe(2);
    expect(snapshot!.referenceSource).not.toBe("seller_original_price");
    expect(deals[0].reason).toMatchObject({ source: "x" }); // existing reason preserved
  });

  it("an old (pre-Stage-11) active deal with no snapshot is reconciled from stored evidence only — no provider call", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const old = deal({ reason: {} });

    await run([old], [observation("a.my", 100), observation("b.my", 104)]).promise;

    expect(readSnapshot(old.reason)).not.toBeNull();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("is idempotent: the maintenance query only loads deals WITHOUT a snapshot, so a second run touches nothing", async () => {
    const deals = [deal()];
    const stored = [observation("a.my", 100), observation("b.my", 104)];
    const { repo } = fakeRepo(deals, stored);

    const first = await reconcileDealSnapshots({ now: NOW, repo });
    const second = await reconcileDealSnapshots({ now: NOW, repo });

    expect(first.updated).toBe(1);
    expect(second).toMatchObject({ scanned: 0, updated: 0 });
    expect(repo.writeDealSnapshot).toHaveBeenCalledTimes(1);
  });

  it("inline mode: an unchanged snapshot is skipped, but a NEWER observation refreshes it", async () => {
    const deals = [deal()];
    const stored = [observation("a.my", 100), observation("b.my", 104)];
    const { repo } = fakeRepo(deals, stored);

    expect((await reconcileDealSnapshots({ now: NOW, repo, productId: "p1" })).updated).toBe(1);
    expect(await reconcileDealSnapshots({ now: NOW, repo, productId: "p1" })).toMatchObject({ updated: 0, skipped: { unchanged: 1 } });

    const later = await reconcileDealSnapshots({
      now: new Date(NOW.getTime() + 3_600_000),
      productId: "p1",
      repo: { ...repo, loadObservationsForProducts: async () => [...stored, observation("c.my", 101, { observedAt: new Date(NOW.getTime() + 1_800_000).toISOString() })] },
    });

    expect(later.updated).toBe(1);
    expect(repo.writeDealSnapshot).toHaveBeenCalledTimes(2);
  });

  it("a seller's own original price is never evidence: with no stored observations nothing is written", async () => {
    const sellerOnly = deal({ sellerOriginalPrice: 300, reason: {} });
    const { calls, promise } = run([sellerOnly], []);

    expect(await promise).toMatchObject({ updated: 0, scanned: 0 });
    expect(calls.writes).toEqual([]);
  });

  it("with observations, the seller's price is passed only as the ignored, non-independent signal", async () => {
    const withSeller = deal({ sellerOriginalPrice: 300, reason: {} });

    await run([withSeller], [observation("a.my", 100), observation("b.my", 104)]).promise;

    const snapshot = readSnapshot(withSeller.reason)!;

    expect(snapshot.referenceSource).not.toBe("seller_original_price");
    expect(snapshot.ignored.some((entry) => entry.kind === "seller_original_price")).toBe(true);
  });

  it("an ambiguous relationship does not fuse: evidence under a foreign key, or attributed to another product, is ignored", async () => {
    const foreignKey = run([deal({ reason: {} })], [observation("a.my", 100, { queryKey: "other|key|" }), observation("b.my", 104, { queryKey: "other|key|" })]);

    expect(await foreignKey.promise).toMatchObject({ updated: 0, matched: 0, skipped: { ambiguous_product: 1 } });
    expect(foreignKey.calls.writes).toEqual([]);

    const otherProduct = run([deal({ reason: {} })], [observation("a.my", 100, { productId: "OTHER" })]);

    expect(await otherProduct.promise).toMatchObject({ updated: 0, scanned: 0 });
    expect(otherProduct.calls.writes).toEqual([]);
  });

  it("a mismatched variant is dropped by the existing variant logic (no fusion from a different variant)", async () => {
    const { calls, promise } = run([deal({ listingTitle: "Anker PowerCore 20000mAh Power Bank", reason: {} })], [observation("a.my", 100, { productTitle: "Anker PowerCore 10000mAh Power Bank" })]);
    const result = await promise;

    expect(result.updated).toBe(0);
    expect(calls.writes).toEqual([]);
  });

  it("no usable identity -> skipped; the batch is bounded in the database AND in fusion", async () => {
    expect(await run([deal({ listingTitle: "Cool Gadget", productName: "Cool Gadget", productBrand: null })], [observation("a.my", 100)]).promise).toMatchObject({ skipped: { no_identity: 1 } });

    const many = Array.from({ length: 8 }, (_, i) => deal({ dealId: `d${i}`, listingId: `l${i}`, reason: {} }));
    const { calls, promise } = run(many, [observation("a.my", 100), observation("b.my", 104)]);
    const result = await promise;

    expect(RECONCILE_MAINTENANCE_BATCH).toBeLessThanOrEqual(2);
    expect(RECONCILE_INLINE_BATCH).toBe(1);
    expect(result.scanned).toBe(RECONCILE_DEAL_FETCH); // the database LIMIT, not the 8 available
    expect(calls.writes).toHaveLength(RECONCILE_MAINTENANCE_BATCH);
    expect(calls.historyReads).toBe(RECONCILE_MAINTENANCE_BATCH);
  });

  it("every candidate query is narrowed and limited at the database layer (no unbounded scan, no N x M loop)", async () => {
    const { calls, promise } = run(Array.from({ length: 10 }, (_, i) => deal({ dealId: `d${i}`, reason: {} })), [observation("a.my", 100)]);

    await promise;

    expect(calls.dealQueries).toEqual([{ limit: RECONCILE_DEAL_FETCH, productIds: ["p1"], missingSnapshotOnly: true }]);
    expect(calls.observationLimits).toEqual([RECONCILE_OBSERVATION_FETCH]);
    expect(RECONCILE_DEAL_FETCH * RECONCILE_OBSERVATION_FETCH).toBeLessThanOrEqual(300);
    expect(RECONCILE_CANDIDATE_PRODUCTS).toBeLessThanOrEqual(6);
  });

  it("inline mode loads exactly one deal for exactly that product and does not filter on snapshot presence", async () => {
    const { calls, promise } = run([deal(), deal({ dealId: "d2", listingId: "l2" })], [observation("a.my", 100), observation("b.my", 104)], { productId: "p1" });

    await promise;
    expect(calls.dealQueries).toEqual([{ limit: 1, productIds: ["p1"], missingSnapshotOnly: false }]);
  });

  it("history unavailable is no information, not a verdict: nothing is persisted", async () => {
    const { repo } = fakeRepo([deal({ reason: {} })], [observation("a.my", 100), observation("b.my", 104)]);

    expect(await reconcileDealSnapshots({ now: NOW, repo: { ...repo, loadListingPricePoints: async () => null } })).toMatchObject({ updated: 0, skipped: { history_unavailable: 1 } });
    expect(repo.writeDealSnapshot).not.toHaveBeenCalled();
  });

  it("identity keys cover both the listing title and the canonical product name", () => {
    const keys = dealQueryKeys(deal({ listingTitle: "Anker PowerCore 20000mAh Power Bank 2024", productName: "PowerCore 20000mAh Power Bank", productBrand: "Anker" }), (text) => extractShopeeProductIdentity(text));

    expect(keys.length).toBeGreaterThanOrEqual(1);
  });
});

describe("the one write only ever touches an ACTIVE deal's reason", () => {
  it("never matches a non-active deal and never changes status or prices; a concurrent writer wins", async () => {
    vi.resetModules();
    const captured: { update?: Record<string, unknown>; filters: Array<[string, unknown]>; rows: unknown[] } = { filters: [], rows: [{ id: "deal-1" }] };
    const chain: Record<string, unknown> = {
      update: (payload: Record<string, unknown>) => {
        captured.update = payload;

        return chain;
      },
      eq: (column: string, value: unknown) => {
        captured.filters.push([column, value]);

        return chain;
      },
      select: () => Promise.resolve({ data: captured.rows, error: null }),
    };

    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: () => chain } }));

    const { writeDealSnapshot } = await import("./reconcile-repository");
    const snapshot = { version: 1 } as never;

    expect(await writeDealSnapshot({ dealId: "deal-1", updatedAt: "T0", reason: { keep: 1 } }, snapshot)).toBe("written");
    expect(Object.keys(captured.update!)).toEqual(["reason"]);
    expect(captured.update).toEqual({ reason: { keep: 1, priceIntelligence: snapshot } });
    expect(captured.filters).toEqual([["id", "deal-1"], ["status", "active"], ["updated_at", "T0"]]);

    captured.rows = [];
    expect(await writeDealSnapshot({ dealId: "deal-1", updatedAt: "T0", reason: {} }, snapshot)).toBe("conflict");
  });
});

describe("Stage 11 proof and Stage 12 follow naturally", () => {
  const marketingRow = (reason: unknown) => ({
    id: "deal-1", status: "active", management_source: "automated", score: 80, current_price: 90, reference_price: 500, starts_at: daysAgo(1), expires_at: null, created_at: new Date(NOW.getTime() - 3_600_000).toISOString(), reason,
    listing: { id: "l1", stock_status: "in_stock", last_seen_at: new Date(NOW.getTime() - 1_800_000).toISOString(), image_url: "https://img", affiliate_url: "https://aff", product_url: "https://p", marketplace: { name: "Shopee" }, merchant: { name: "Shopee" }, product: { id: "p1", name: TITLE, slug: "anker-powercore", brand: "Anker", image_url: "https://img", category: { name: "Power" } } },
  });
  const plan = (reason: unknown) =>
    buildMarketingPlan({ facts: dealRowToFacts(marketingRow(reason), new Map())!, history: [], occupied: {}, now: NOW, destinationFor: (platform) => `https://cheapskit.com/products/anker-powercore?src=${platform}&campaign=c` });

  it("Stage 12 stays SKIP without a snapshot; once the snapshot exists it is re-evaluated on the same rules (no bypass)", async () => {
    const before = plan({});

    expect(before.decision).toBe("SKIP");
    expect(before.eligibility.blockers).toContain("no_intelligence_snapshot");

    const reconciled = deal({ reason: {} });

    await run([reconciled], [observation("a.my", 100), observation("b.my", 104)]).promise;

    const after = plan(reconciled.reason);

    expect(after.eligibility.blockers).not.toContain("no_intelligence_snapshot");
    // Whatever the evidence strength says is what Stage 12 now enforces — the seller's reference_price (500) is not used.
    expect(after.economics.reference === null || after.economics.reference < 500).toBe(true);
  });

  it("proof: fused intelligence is PASS only after a real market-backed snapshot; with observations but no active deal it explains itself", () => {
    const base = { states: [], hardLimit: 42 };
    const row = (input: Parameters<typeof deriveStage11Proof>[0]) => Object.fromEntries(deriveStage11Proof(input).map((r) => [r.label, r]));

    const noDeal = row({ ...base, storedObservationCount: 2, fusedMarketSnapshots: 0, matchedActiveDeals: 0, awaitingSnapshot: 0 });

    expect(noDeal["Independent observation"].state).toBe("PASS");
    expect(noDeal["Fused intelligence"].state).toBe("WAITING");
    expect(noDeal["Fused intelligence"].detail).toContain("observations=2 matchedActiveDeals=0 eligibleForFusion=0");

    const waiting = row({ ...base, storedObservationCount: 2, fusedMarketSnapshots: 0, matchedActiveDeals: 1, awaitingSnapshot: 1 });

    expect(waiting["Fused intelligence"].state).toBe("WAITING");
    expect(waiting["Fused intelligence"].detail).toContain("eligibleForFusion=1");
    expect(row({ ...base, storedObservationCount: 2, fusedMarketSnapshots: 1, matchedActiveDeals: 1, awaitingSnapshot: 0 })["Fused intelligence"].state).toBe("PASS");
  });
});

describe("the real queries are narrowed and limited in the database", () => {
  it("candidate products, deals and observations each carry a LIMIT; deals filter on product, status and (maintenance) missing snapshot", async () => {
    vi.resetModules();
    const log: string[] = [];
    const builder = (table: string) => {
      const chain: Record<string, unknown> = {};

      for (const method of ["select", "eq", "in", "is", "not", "gte", "order", "limit"]) {
        chain[method] = (...args: unknown[]) => {
          log.push(`${table}.${method}(${args.map((arg) => (typeof arg === "object" ? JSON.stringify(arg) : String(arg))).join(",")})`);

          return chain;
        };
      }

      chain.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });

      return chain;
    };

    vi.doMock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: builder } }));

    const repo = await import("./reconcile-repository");

    await repo.loadRecentlyObservedProductIds(NOW, 24);
    await repo.loadReconcilableDeals({ limit: 4, productIds: ["p1", "p2"], missingSnapshotOnly: true });
    await repo.loadObservationsForProducts(["p1"], NOW, 60);

    const text = log.join("\n");

    expect(text).toContain("market_price_observations.limit(24)");
    expect(text).toContain('deals.eq(status,active)');
    expect(text).toContain('deals.in(listing.product_id,["p1","p2"])');
    expect(text).toContain("deals.is(reason->priceIntelligence,null)");
    expect(text).toContain("deals.limit(4)");
    expect(text).toContain("market_price_observations.limit(60)");
    expect(text).toContain('market_price_observations.in(product_id,["p1"])');
    // An empty product list never queries at all.
    log.length = 0;
    await repo.loadReconcilableDeals({ limit: 4, productIds: [] });
    await repo.loadObservationsForProducts([], NOW, 60);
    expect(log).toEqual([]);
  });
});
