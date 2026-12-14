import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: {} }));

import { buildApifyVerificationReport, type ApifyVerificationReportInput } from "./apify-verification-report";
import { recordApifyVerificationOutcome } from "./apify-verification-observability";

const CONTEXT = { runId: "run-1", sourceId: "source-1" };

function report(overrides: Partial<ApifyVerificationReportInput> = {}) {
  return buildApifyVerificationReport({ persisted: 1, eligible: 1, failedPrefilter: 0, skippedUnchangedPrice: 0, deferredBudgetUpfront: 0, attempted: 0, outcomes: [], failed: 0, budget: null, ...overrides });
}

function deps(overrides: Record<string, unknown> = {}) {
  return {
    loadRunMetadata: vi.fn(async () => ({ existing: "kept" }) as Record<string, unknown> | null),
    saveRunMetadata: vi.fn(async () => true),
    recordEvent: vi.fn(async () => ({ recorded: true })),
    ...overrides,
  };
}

let fetchSpy: ReturnType<typeof vi.fn>;

beforeEach(() => {
  fetchSpy = vi.fn(() => {
    throw new Error("real network call attempted in test");
  });
  vi.stubGlobal("fetch", fetchSpy);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("recordApifyVerificationOutcome — import_runs.metadata", () => {
  it("merges the summary into the run's existing metadata under apifyShopeeVerification", async () => {
    const d = deps();
    const r = report({ attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "activated" }] });

    const result = await recordApifyVerificationOutcome(CONTEXT, r, d);

    expect(result.metadataSaved).toBe(true);
    expect(d.loadRunMetadata).toHaveBeenCalledWith("run-1");
    expect(d.saveRunMetadata).toHaveBeenCalledWith("run-1", { existing: "kept", apifyShopeeVerification: r });
  });

  it("works when the run has no metadata yet", async () => {
    const d = deps({ loadRunMetadata: vi.fn(async () => null) });

    await recordApifyVerificationOutcome(CONTEXT, report(), d);

    expect(d.saveRunMetadata).toHaveBeenCalledWith("run-1", { apifyShopeeVerification: expect.objectContaining({ result: "no_candidates" }) });
  });

  it("records the summary for EVERY outcome, including activated and no_candidates", async () => {
    for (const r of [report({ persisted: 0, eligible: 0 }), report({ attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "activated" }] })]) {
      const d = deps();

      await recordApifyVerificationOutcome(CONTEXT, r, d);

      expect(d.saveRunMetadata).toHaveBeenCalledTimes(1);
    }
  });
});

describe("recordApifyVerificationOutcome — operational events", () => {
  it("a failed verification writes ONE existing-type event tied to the import run and source", async () => {
    const d = deps();

    const result = await recordApifyVerificationOutcome(CONTEXT, report({ attempted: 1, failed: 1 }), d);

    expect(result.eventRecorded).toBe(true);
    expect(d.recordEvent).toHaveBeenCalledTimes(1);
    expect(d.recordEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: "deal_evaluation_failed",
        importRunId: "run-1",
        sourceId: "source-1",
        summary: expect.stringContaining("Apify Shopee verification failed"),
        metadata: expect.objectContaining({ verification: "apify_shopee", result: "failed" }),
      })
    );
  });

  it.each([
    ["deferred_budget", { deferredBudgetUpfront: 1 }],
    ["insufficient_market_evidence", { attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "insufficient_market_evidence" as const }] }],
    ["weak_or_rejected", { attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "weak_or_rejected" as const }] }],
    ["ai_unavailable", { attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "ai_unavailable" as const }] }],
    ["activated", { attempted: 1, outcomes: [{ listingId: "l", itemId: "i", result: "activated" as const }] }],
    ["no_candidates", { persisted: 0, eligible: 0 }],
  ])("expected safe outcome %s is NOT an error event (it lives in the run metadata)", async (_code, overrides) => {
    const d = deps();

    await recordApifyVerificationOutcome(CONTEXT, report(overrides), d);

    expect(d.recordEvent).not.toHaveBeenCalled();
  });
});

describe("recordApifyVerificationOutcome — failure isolation", () => {
  it("never throws when the metadata read fails, and still records the failure event", async () => {
    const d = deps({ loadRunMetadata: vi.fn(async () => { throw new Error("db down"); }) });

    await expect(recordApifyVerificationOutcome(CONTEXT, report({ attempted: 1, failed: 1 }), d)).resolves.toMatchObject({ metadataSaved: false, eventRecorded: true });
  });

  it("never throws when the metadata write fails or returns false", async () => {
    await expect(recordApifyVerificationOutcome(CONTEXT, report(), deps({ saveRunMetadata: vi.fn(async () => { throw new Error("db down"); }) }))).resolves.toMatchObject({ metadataSaved: false });
    await expect(recordApifyVerificationOutcome(CONTEXT, report(), deps({ saveRunMetadata: vi.fn(async () => false) }))).resolves.toMatchObject({ metadataSaved: false });
  });

  it("never throws when the operational event write throws", async () => {
    const d = deps({ recordEvent: vi.fn(async () => { throw new Error("db down"); }) });

    await expect(recordApifyVerificationOutcome(CONTEXT, report({ attempted: 1, failed: 1 }), d)).resolves.toMatchObject({ metadataSaved: true, eventRecorded: false });
  });

  it("makes no external network call", async () => {
    await recordApifyVerificationOutcome(CONTEXT, report({ attempted: 1, failed: 1 }), deps());

    expect(fetchSpy).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
