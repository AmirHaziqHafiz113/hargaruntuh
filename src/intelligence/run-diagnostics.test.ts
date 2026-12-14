import { describe, expect, it, vi } from "vitest";

import { createFakeIntelligenceRepo } from "@/test-support/intelligence-fake-repo";

import { buildRunDiagnostics, causeOf, createRunCollector, encodeRunDiagnostics, parseRunDiagnostics } from "./run-diagnostics";
import { runMarketIntelligenceJob } from "./refresh-job";
import type { RefreshPlan } from "./refresh-repository";
import { NOW } from "./test-helpers";

const base = { ranAt: NOW, outcome: "no_usable_evidence", productName: "Sharp Aircond", modelCode: "AHXP18YMD", queryKey: "sharp|j tech|", observationsWritten: 0, requests: 21, invocationRequests: 27, hardLimit: 42 };

describe("run diagnostics collector", () => {
  it("counts candidates and groups rejections by safe cause", () => {
    const collector = createRunCollector();

    collector.sink.summary({ query: "q", provider: "tavily", resultCount: 6, acceptedCandidateCount: 0, rejectedCandidateCount: 3, finalObservationCount: 0, finalReason: "FETCH_FAILED" });
    collector.sink.summary({ query: "q", provider: "known_retailer_urls", resultCount: 4, acceptedCandidateCount: 0, rejectedCandidateCount: 0, finalObservationCount: 0, finalReason: "FETCH_FAILED" });
    collector.sink.candidate({ domain: "a.my", stage: "tavily_query_1", outcome: "rejected", reason: "FETCH_FAILED", detail: "fetch_http_403", pricePresent: false });
    collector.sink.candidate({ domain: "b.my", stage: "tavily_query_1", outcome: "rejected", reason: "IDENTITY_LOW", detail: "model_code_missing", pricePresent: true });
    collector.sink.candidate({ domain: "c.my", stage: "tavily_query_1", outcome: "rejected", reason: "IDENTITY_LOW", detail: "model_code_missing", pricePresent: true });
    collector.sink.candidate({ domain: "d.my", stage: "tavily_query_2", outcome: "rejected", reason: "NO_PRICE", pricePresent: false });
    collector.sink.candidate({ domain: "e.my", stage: "tavily_query_2", outcome: "accepted", pricePresent: true });

    expect(collector.snapshot()).toEqual({
      queries: 1,
      candidatesReturned: 6,
      candidatesChecked: 5,
      accepted: 1,
      rejected: 4,
      rejections: { fetch_http_403: 1, model_code_missing: 2, no_price: 1 },
    });
  });

  it("anything outside the fixed vocabulary collapses to 'other' (no free text can be persisted)", () => {
    expect(causeOf({ reason: "FETCH_FAILED", detail: "https://secret.example/?token=abc" })).toBe("other");
    expect(causeOf({ reason: "NOT_PRODUCT_PAGE" })).toBe("not_product_page");
    expect(causeOf({ reason: "AI_UNCERTAIN" })).toBe("ai_uncertain");
  });
});

describe("run diagnostics persistence format", () => {
  it("round-trips, is bounded, and holds no URL / secret / body", () => {
    const diag = buildRunDiagnostics({ ...base, productName: "Sharp https://evil.example/path?apikey=sk-123 Aircond", collected: { queries: 2, candidatesReturned: 10, candidatesChecked: 8, accepted: 0, rejected: 8, rejections: { no_price: 8 } } });
    const text = encodeRunDiagnostics(diag);

    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text).not.toMatch(/https?:|apikey|sk-123/i);
    expect(parseRunDiagnostics(text)).toMatchObject({ outcome: "no_usable_evidence", modelCode: "AHXP18YMD", strategy: "exact_model_code", queries: 2, withinHardLimit: true, rejections: { no_price: 8 } });
  });

  it("flags a run over the hard limit and treats a legacy label / garbage as no summary", () => {
    expect(buildRunDiagnostics({ ...base, invocationRequests: 43, collected: null }).withinHardLimit).toBe(false);
    expect(parseRunDiagnostics("refreshed")).toBeNull();
    expect(parseRunDiagnostics("{not json")).toBeNull();
    expect(parseRunDiagnostics(null)).toBeNull();
  });

  it("drops unknown rejection keys when reading back", () => {
    const text = JSON.stringify({ ...buildRunDiagnostics({ ...base, collected: null }), rejections: { no_price: 2, "<script>": 9 } });

    expect(parseRunDiagnostics(text)?.rejections).toEqual({ no_price: 2 });
  });
});

describe("refresh job persists its run summary on the existing attempt write", () => {
  const plan: RefreshPlan = {
    candidates: [{ productId: "p1", hasActiveDeal: true, matchesPlannedTarget: false, clicks30d: 0, discoveredAt: null, lastObservationAt: null, lastAttemptAt: null, consecutiveFailures: 0 }],
    products: new Map([["p1", { id: "p1", name: "Sharp J-Tech AHXP18YMD", brand: "Sharp" }]]),
    states: new Map(),
  };
  const refreshRepo = { loadRefreshPlan: vi.fn(async () => plan) } as unknown as typeof import("./refresh-repository");

  it("stores one summary per run — same single attempt write, no extra repository call", async () => {
    const repo = createFakeIntelligenceRepo();
    const collected = { queries: 2, candidatesReturned: 7, candidatesChecked: 5, accepted: 0, rejected: 5, rejections: { model_code_missing: 3, fetch_http_403: 2 } };

    await runMarketIntelligenceJob({ repo, refreshRepo, now: NOW, identityReady: () => true, acquire: async () => ({ ok: false, stored: 0, label: "no_evidence_found", collected, modelCode: "AHXP18YMD", queryKey: "sharp|x|" }) });

    expect(repo.state.attempts).toHaveLength(1);
    expect(repo.state.diagnostics).toHaveLength(1);
    expect(parseRunDiagnostics(repo.state.diagnostics[0])).toMatchObject({ outcome: "no_usable_evidence", strategy: "exact_model_code", rejected: 5, rejections: { model_code_missing: 3, fetch_http_403: 2 } });
  });

  it("observations written is recorded as observations_written", async () => {
    const repo = createFakeIntelligenceRepo();

    await runMarketIntelligenceJob({ repo, refreshRepo, now: NOW, identityReady: () => true, acquire: async () => ({ ok: true, stored: 2, label: "refreshed", modelCode: null, queryKey: "k" }) });

    expect(parseRunDiagnostics(repo.state.diagnostics[0])).toMatchObject({ outcome: "observations_written", observationsWritten: 2, strategy: "generic_phrase" });
  });
});
