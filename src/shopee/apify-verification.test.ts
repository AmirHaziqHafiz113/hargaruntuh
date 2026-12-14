import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./analyze", () => ({ runShopeeDealPipeline: vi.fn() }));
// bounded-retail-benchmark.ts imports the real Supabase-backed market modules; nothing here calls them.
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import type { ShopeeCatalogItem } from "@/ingestion/adapters/shopee-my/types";
import type { PersistedIngestionItem } from "@/ingestion/types";

import { createScheduledInvocationBudget, SCHEDULED_SUBREQUEST_BUDGET_LIMIT } from "@/operations/scheduler/scheduled-invocation-budget";

import {
  APIFY_DEFERRED_REASON,
  APIFY_MARKET_BUDGET_PER_VERIFICATION,
  APIFY_RUN_BASE_RESERVED_COST,
  APIFY_VERIFICATION_FIXED_COST,
  APIFY_VERIFICATION_PRE_MARKET_COST,
  APIFY_VERIFICATION_TAIL_RESERVED_COST,
  buildApifyShopeeFacts,
  MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN,
  selectApifyVerificationCandidates,
  toApifyVerificationReport,
  verifyApifyShopeeCandidates,
} from "./apify-verification";
import { type BoundedRetailBenchmark } from "./market/bounded-retail-benchmark";

/** A fake bounded provider: never touches Tavily, DeepSeek, retailers or Supabase. */
function fakeBounded(flags: { evidenceCapped?: boolean; overrun?: boolean } = {}) {
  const fetchObservations = vi.fn(async () => ({ observations: [] }));
  const create = vi.fn<(limit: number) => BoundedRetailBenchmark>((limit) => ({
    provider: { providerName: "fake", fetchObservations },
    state: { limit, used: 0, remaining: limit, evidenceCapped: flags.evidenceCapped ?? false, overrun: flags.overrun ?? false },
  }));

  return { create, fetchObservations };
}

function item(id: number, overrides: Partial<ShopeeCatalogItem> = {}): ShopeeCatalogItem {
  return { itemId: String(id), shopId: "9", title: `Item ${id}`, shopName: "Shopee Shop 9", currentPrice: 70, originalPrice: 100, rating: 4.8, ...overrides };
}

function persisted(raw: ShopeeCatalogItem, overrides: Partial<PersistedIngestionItem> = {}): PersistedIngestionItem {
  return { raw, listingId: `listing-${raw.itemId}`, created: true, priceChanged: true, ...overrides };
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("selectApifyVerificationCandidates — cheap gate before any expensive work", () => {
  it("rows that fail the pre-filter never become candidates", () => {
    const rows = [
      persisted(item(1, { currentPrice: 90 })), // 10% discount
      persisted(item(2, { rating: 4.0 })),
      persisted(item(3, { originalPrice: undefined })),
      persisted(item(4, { originalPrice: 60 })),
    ];

    expect(selectApifyVerificationCandidates(rows)).toEqual([]);
  });

  it("unchanged re-observations (not new, price not moved) are skipped", () => {
    expect(selectApifyVerificationCandidates([persisted(item(1), { created: false, priceChanged: false })])).toEqual([]);
    expect(selectApifyVerificationCandidates([persisted(item(1), { created: false, priceChanged: true })])).toHaveLength(1);
  });

  it("ignores non-catalog raw values defensively", () => {
    expect(selectApifyVerificationCandidates([{ raw: null, listingId: "x", created: true, priceChanged: true }, { raw: "str", listingId: "y", created: true, priceChanged: true }])).toEqual([]);
  });

  it("caps at exactly 1 per run by default, taking the best listed discount first", () => {
    expect(MAX_APIFY_SHOPEE_VERIFICATIONS_PER_RUN).toBe(1);

    const rows = [persisted(item(1, { currentPrice: 70 })), persisted(item(2, { currentPrice: 40 })), persisted(item(3, { currentPrice: 50 })), persisted(item(4, { currentPrice: 30 }))];

    expect(selectApifyVerificationCandidates(rows).map((c) => c.item.itemId)).toEqual(["4"]);
    expect(selectApifyVerificationCandidates(rows, 2).map((c) => c.item.itemId)).toEqual(["4", "2"]);
  });
});

describe("buildApifyShopeeFacts", () => {
  it("builds trusted facts with no affiliate URL, MYR, NORMAL qualifier and the seller original price only as a reference", () => {
    expect(buildApifyShopeeFacts(item(5, { productUrl: "https://shopee.com.my/x-i.9.5", imageUrl: "https://i/x.jpg" }))).toEqual({
      marketplace: "shopee",
      itemId: "5",
      shopId: "9",
      title: "Item 5",
      canonicalUrl: "https://shopee.com.my/x-i.9.5",
      affiliateUrl: "",
      imageUrl: "https://i/x.jpg",
      currentPrice: 70,
      priceQualifier: "NORMAL",
      referencePrice: 100,
      currency: "MYR",
      availability: null,
      shopName: "Shopee Shop 9",
    });
  });

  it("builds a canonical URL from shop/item ids when none was supplied, and rejects a non-numeric price", () => {
    expect(buildApifyShopeeFacts(item(5))?.canonicalUrl).toMatch(/-i\.9\.5$/);
    expect(buildApifyShopeeFacts(item(5, { currentPrice: Number.NaN }))).toBeNull();
  });
});

describe("verifyApifyShopeeCandidates", () => {
  it("passing rows reach the shared Shopee pipeline as an AUTOMATED owner, with the already-persisted listing id and a bounded market provider", async () => {
    const runPipeline = vi.fn().mockResolvedValue({ status: "STRONG_DEAL" });
    const bounded = fakeBounded();

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, createBoundedProvider: bounded.create });

    expect(runPipeline).toHaveBeenCalledTimes(1);
    expect(runPipeline).toHaveBeenCalledWith(
      expect.objectContaining({ itemId: "1", affiliateUrl: "" }),
      expect.objectContaining({ managementSource: "automated", existingListingId: "listing-1", fetchMarketObservations: expect.any(Function), deferJudge: expect.any(Function) })
    );
    expect(summary).toMatchObject({ eligible: 1, verified: 1, strongDeals: 1, deferredForBudget: 0 });
  });

  it("failed-pre-filter rows never invoke the expensive pipeline or even build a market provider", async () => {
    const runPipeline = vi.fn();
    const bounded = fakeBounded();

    const summary = await verifyApifyShopeeCandidates([persisted(item(1, { rating: 3 })), persisted(item(2, { currentPrice: 95 }))], { runPipeline, createBoundedProvider: bounded.create });

    expect(runPipeline).not.toHaveBeenCalled();
    expect(bounded.create).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ persisted: 2, eligible: 0, verified: 0 });
  });

  it("never calls the pipeline more than once per run by default, however many rows were persisted", async () => {
    const runPipeline = vi.fn().mockResolvedValue({ status: "WATCH" });
    const rows = Array.from({ length: 10 }, (_, i) => persisted(item(i + 1)));

    await verifyApifyShopeeCandidates(rows, { runPipeline, createBoundedProvider: fakeBounded().create });

    expect(runPipeline).toHaveBeenCalledTimes(1);
  });

  it("stops spending once the AI judge is unavailable (multi-candidate override, ample budget)", async () => {
    const runPipeline = vi.fn().mockResolvedValue({ status: "AI_UNAVAILABLE" });

    const summary = await verifyApifyShopeeCandidates([persisted(item(1)), persisted(item(2, { currentPrice: 50 }))], {
      runPipeline,
      max: 2,
      budget: createScheduledInvocationBudget(500),
      createBoundedProvider: fakeBounded().create,
    });

    expect(runPipeline).toHaveBeenCalledTimes(1);
    expect(summary.stoppedEarly).toBe(true);
  });

  it("a throwing verification does not abort the rest or surface an error", async () => {
    const runPipeline = vi.fn().mockRejectedValueOnce(new Error("tavily down")).mockResolvedValueOnce({ status: "WATCH" });

    const summary = await verifyApifyShopeeCandidates([persisted(item(1)), persisted(item(2, { currentPrice: 50 }))], {
      runPipeline,
      max: 2,
      budget: createScheduledInvocationBudget(500),
      createBoundedProvider: fakeBounded().create,
    });

    expect(runPipeline).toHaveBeenCalledTimes(2);
    expect(summary.verified).toBe(1);
  });
});

describe("verifyApifyShopeeCandidates — hard request budget (never exceeds the 45 ceiling)", () => {
  it("the 45 is fully and explicitly split: base + pre-market + mandatory tail + optional market allowance", () => {
    expect(SCHEDULED_SUBREQUEST_BUDGET_LIMIT).toBe(45);
    expect(APIFY_VERIFICATION_FIXED_COST).toBe(APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST);
    expect(APIFY_RUN_BASE_RESERVED_COST + APIFY_VERIFICATION_FIXED_COST + APIFY_MARKET_BUDGET_PER_VERIFICATION).toBe(45);
    expect(APIFY_MARKET_BUDGET_PER_VERIFICATION).toBeGreaterThan(0);
  });

  it("the mandatory tail is reserved BEFORE optional evidence: the market allowance is only what is left after base, pre-market reads and the whole tail", async () => {
    const budget = createScheduledInvocationBudget();
    const bounded = fakeBounded();

    await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline: vi.fn().mockResolvedValue({ status: "WATCH" }), budget, createBoundedProvider: bounded.create });

    expect(bounded.create).toHaveBeenCalledTimes(1);
    expect(bounded.create).toHaveBeenCalledWith(SCHEDULED_SUBREQUEST_BUDGET_LIMIT - APIFY_RUN_BASE_RESERVED_COST - APIFY_VERIFICATION_PRE_MARKET_COST - APIFY_VERIFICATION_TAIL_RESERVED_COST, APIFY_VERIFICATION_TAIL_RESERVED_COST);
    expect(budget.used).toBeLessThanOrEqual(budget.limit);
    expect(budget.remaining).toBe(0);
  });

  it("a larger invocation budget cannot silently widen one verification's optional fan-out", async () => {
    const bounded = fakeBounded();

    await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline: vi.fn().mockResolvedValue({ status: "WATCH" }), budget: createScheduledInvocationBudget(500), createBoundedProvider: bounded.create });

    expect(bounded.create).toHaveBeenCalledWith(APIFY_MARKET_BUDGET_PER_VERIFICATION, APIFY_VERIFICATION_TAIL_RESERVED_COST);
  });

  it("insufficient REQUIRED capacity (pre-market reads + the mandatory tail) defers before ANY external work: zero pipeline calls, zero market providers", async () => {
    const runPipeline = vi.fn();
    const bounded = fakeBounded();
    const tooSmall = createScheduledInvocationBudget(APIFY_RUN_BASE_RESERVED_COST + APIFY_VERIFICATION_FIXED_COST - 1);
    const fetchSpy = vi.fn();

    vi.stubGlobal("fetch", fetchSpy);

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, budget: tooSmall, createBoundedProvider: bounded.create });

    expect(runPipeline).not.toHaveBeenCalled();
    expect(bounded.create).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(summary).toMatchObject({ eligible: 1, verified: 0, deferredForBudget: 1 });
    expect(tooSmall.used).toBeLessThanOrEqual(tooSmall.limit);
    expect(toApifyVerificationReport(summary).result).toBe("deferred_budget");

    vi.unstubAllGlobals();
  });

  it("exactly enough required capacity runs the verification (the boundary is not off by one)", async () => {
    const runPipeline = vi.fn().mockResolvedValue({ status: "WATCH" });
    const exact = createScheduledInvocationBudget(APIFY_RUN_BASE_RESERVED_COST + APIFY_VERIFICATION_FIXED_COST);

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, budget: exact, createBoundedProvider: fakeBounded().create });

    expect(runPipeline).toHaveBeenCalledTimes(1);
    expect(summary.deferredForBudget).toBe(0);
    expect(exact.used).toBeLessThanOrEqual(exact.limit);
  });

  it("a budget already spent elsewhere (cannot even reserve the run's base cost) defers everything without any call", async () => {
    const budget = createScheduledInvocationBudget();

    budget.reserve(40);

    const runPipeline = vi.fn();

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, budget, createBoundedProvider: fakeBounded().create });

    expect(runPipeline).not.toHaveBeenCalled();
    expect(summary.deferredForBudget).toBe(1);
    expect(budget.used).toBe(40);
  });
});

describe("optional-evidence cap is NOT a budget deferral", () => {
  it("evidence capped but the judge runs: the verdict stands and nothing is reported as deferred", async () => {
    const runPipeline = vi.fn(async (_facts, options) => {
      expect(options?.deferJudge?.()).toBeNull();

      return { status: "WATCH" } as never;
    });

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, createBoundedProvider: fakeBounded({ evidenceCapped: true }).create });
    const report = toApifyVerificationReport(summary);

    expect(summary).toMatchObject({ verified: 1, deferredMidRun: 0, evidenceCapped: 1 });
    expect(report).toMatchObject({ result: "weak_or_rejected", deferred: 0 });
    expect(report.counts.optionalEvidenceCapped).toBe(1);
  });

  it("capped evidence with no usable evidence is 'insufficient_market_evidence' — a completed verification, not a deferral", async () => {
    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], {
      runPipeline: vi.fn().mockResolvedValue({ status: "MARKET_BENCHMARK_UNAVAILABLE" }),
      createBoundedProvider: fakeBounded({ evidenceCapped: true }).create,
    });

    expect(toApifyVerificationReport(summary)).toMatchObject({ result: "insufficient_market_evidence", deferred: 0 });
  });

  it("a genuine overrun (the market stage touched the reserved tail) DOES defer the judge — safe degradation", async () => {
    const runPipeline = vi.fn(async (_facts, options) => {
      expect(options?.deferJudge?.()).toBe(APIFY_DEFERRED_REASON);

      return { status: "AI_UNAVAILABLE" } as never;
    });

    const summary = await verifyApifyShopeeCandidates([persisted(item(1))], { runPipeline, createBoundedProvider: fakeBounded({ overrun: true }).create });

    expect(summary).toMatchObject({ verified: 1, deferredMidRun: 1 });
    expect(toApifyVerificationReport(summary).result).toBe("deferred_budget");
  });
});
