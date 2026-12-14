import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./analyze", () => ({ runShopeeDealPipeline: vi.fn() }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import type { ShopeeCatalogItem } from "@/ingestion/adapters/shopee-my/types";
import type { PersistedIngestionItem } from "@/ingestion/types";

import { runApifyPostIngestion } from "./apify-post-ingestion";
import type { ApifyVerificationSummary } from "./apify-verification";
import type { BoundedRetailBenchmark } from "./market/bounded-retail-benchmark";

const CONTEXT = { runId: "run-1", sourceId: "source-1" };

function item(id: number, overrides: Partial<ShopeeCatalogItem> = {}): ShopeeCatalogItem {
  return { itemId: String(id), shopId: "9", title: `Item ${id}`, shopName: "Shopee Shop 9", currentPrice: 70, originalPrice: 100, rating: 4.8, ...overrides };
}

const persisted = (raw: ShopeeCatalogItem, overrides: Partial<PersistedIngestionItem> = {}): PersistedIngestionItem => ({ raw, listingId: `listing-${raw.itemId}`, created: true, priceChanged: true, ...overrides });

const bounded = (flags: { evidenceCapped?: boolean; overrun?: boolean } = {}) => (limit: number): BoundedRetailBenchmark => ({
  provider: { providerName: "fake", fetchObservations: async () => ({ observations: [] }) },
  state: { limit, used: 0, remaining: limit, evidenceCapped: flags.evidenceCapped ?? false, overrun: flags.overrun ?? false },
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("runApifyPostIngestion — verification outcome reaches the recorder", () => {
  it("deferred_budget: a budget too small to start any verification", async () => {
    const recordOutcome = vi.fn(async () => ({ metadataSaved: true, eventRecorded: false }));
    const { createScheduledInvocationBudget } = await import("@/operations/scheduler/scheduled-invocation-budget");

    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, { recordOutcome, verify: { budget: createScheduledInvocationBudget(30), createBoundedProvider: bounded() } });

    expect(report).toMatchObject({ result: "deferred_budget", attempted: 0, deferred: 1 });
    expect(recordOutcome).toHaveBeenCalledWith(CONTEXT, report, undefined);
  });

  it("deferred_budget (mid-run): the reserved judgement capacity was not intact, so the judge was skipped", async () => {
    const recordOutcome = vi.fn(async () => ({ metadataSaved: true, eventRecorded: false }));
    // Like the real pipeline, consult deferJudge right before the judge; a deferral is the AI_UNAVAILABLE outcome.
    const runPipeline = vi.fn(async (_facts, options) => {
      options?.deferJudge?.();

      return { status: "AI_UNAVAILABLE" } as never;
    });

    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, { recordOutcome, verify: { runPipeline, createBoundedProvider: bounded({ overrun: true }) } });

    expect(report).toMatchObject({ result: "deferred_budget", attempted: 1, verified: 1, deferred: 1, activated: 0 });
  });

  it("insufficient_market_evidence", async () => {
    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, {
      recordOutcome: vi.fn(async () => ({ metadataSaved: true, eventRecorded: false })),
      verify: { runPipeline: vi.fn().mockResolvedValue({ status: "MARKET_BENCHMARK_UNAVAILABLE" }), createBoundedProvider: bounded({ evidenceCapped: true }) },
    });

    expect(report.result).toBe("insufficient_market_evidence");
    expect(report.counts.optionalEvidenceCapped).toBe(1);
  });

  it("activated", async () => {
    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, {
      recordOutcome: vi.fn(async () => ({ metadataSaved: true, eventRecorded: false })),
      verify: { runPipeline: vi.fn().mockResolvedValue({ status: "STRONG_DEAL" }), createBoundedProvider: bounded() },
    });

    expect(report).toMatchObject({ result: "activated", activated: 1 });
  });

  it("no_candidates: an empty run is reported, with ZERO external work", async () => {
    const runPipeline = vi.fn();
    const recordOutcome = vi.fn(async () => ({ metadataSaved: true, eventRecorded: false }));

    const report = await runApifyPostIngestion([], CONTEXT, { recordOutcome, verify: { runPipeline, createBoundedProvider: bounded() } });

    expect(report).toMatchObject({ result: "no_candidates", attempted: 0, verified: 0, budget: null });
    expect(runPipeline).not.toHaveBeenCalled();
    expect(recordOutcome).toHaveBeenCalledTimes(1);
  });

  it("skipped_unchanged_price and the pre-filter counts are explained, not silent", async () => {
    const unchanged = await runApifyPostIngestion([persisted(item(1), { created: false, priceChanged: false })], CONTEXT, { recordOutcome: vi.fn(async () => ({ metadataSaved: true, eventRecorded: false })), verify: { runPipeline: vi.fn(), createBoundedProvider: bounded() } });
    const filtered = await runApifyPostIngestion([persisted(item(2, { rating: 3 }))], CONTEXT, { recordOutcome: vi.fn(async () => ({ metadataSaved: true, eventRecorded: false })), verify: { runPipeline: vi.fn(), createBoundedProvider: bounded() } });

    expect(unchanged).toMatchObject({ result: "skipped_unchanged_price", skipped: 1 });
    expect(filtered).toMatchObject({ result: "no_candidates" });
    expect(filtered.counts.failedPrefilter).toBe(1);
  });
});

describe("runApifyPostIngestion — failure isolation", () => {
  it("a throwing pipeline becomes a 'failed' report and never propagates", async () => {
    const recordOutcome = vi.fn(async () => ({ metadataSaved: true, eventRecorded: true }));

    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, { recordOutcome, verify: { runPipeline: vi.fn().mockRejectedValue(new Error("tavily down")), createBoundedProvider: bounded() } });

    expect(report).toMatchObject({ result: "failed", attempted: 1, verified: 0 });
    expect(recordOutcome).toHaveBeenCalledWith(CONTEXT, report, undefined);
  });

  it("a verifier that blows up outright is still reported as failed", async () => {
    const recordOutcome = vi.fn(async () => ({ metadataSaved: true, eventRecorded: true }));

    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, { recordOutcome, verifyFn: vi.fn().mockRejectedValue(new Error("boom")) });

    expect(report.result).toBe("failed");
    expect(recordOutcome).toHaveBeenCalledTimes(1);
  });

  it("an observability write that throws never propagates and never changes the verification result", async () => {
    const report = await runApifyPostIngestion([persisted(item(1))], CONTEXT, {
      recordOutcome: vi.fn().mockRejectedValue(new Error("db down")),
      verify: { runPipeline: vi.fn().mockResolvedValue({ status: "STRONG_DEAL" }), createBoundedProvider: bounded() },
    });

    expect(report).toMatchObject({ result: "activated", activated: 1 });
  });
});

describe("partition counts feed the summary (selection rule unchanged)", () => {
  it("the verifier summary exposes failedPrefilter / skippedUnchangedPrice", async () => {
    const { verifyApifyShopeeCandidates } = await import("./apify-verification");
    const summary: ApifyVerificationSummary = await verifyApifyShopeeCandidates(
      [persisted(item(1), { created: false, priceChanged: false }), persisted(item(2, { rating: 2 })), persisted(item(3))],
      { runPipeline: vi.fn().mockResolvedValue({ status: "WATCH" }), createBoundedProvider: bounded() }
    );

    expect(summary).toMatchObject({ persisted: 3, eligible: 1, skippedUnchangedPrice: 1, failedPrefilter: 1, attempted: 1 });
  });
});
