import { afterEach, describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => ({ calls: [] as string[] }));
const tables = vi.hoisted(() => ({ data: {} as Record<string, unknown[]> }));

vi.mock("@/lib/supabase-admin", () => {
  const chain = (table: string) => {
    const result = { data: tables.data[table] ?? [], error: null, count: (tables.data[table] ?? []).length };
    const proxy: unknown = new Proxy(
      {},
      {
        get(_target, prop: string) {
          if (prop === "then") return (resolve: (value: unknown) => void) => resolve(result);
          if (["insert", "update", "upsert", "delete"].includes(prop)) {
            return () => {
              writes.calls.push(`${table}.${prop}`);

              return proxy;
            };
          }
          if (prop === "maybeSingle" || prop === "single") return () => Promise.resolve({ data: (tables.data[table] ?? [])[0] ?? null, error: null });

          return () => proxy;
        },
      }
    );

    return proxy;
  };

  return { supabaseAdmin: { from: (table: string) => chain(table) } };
});
import { getAdminDiscoveryPageData } from "./discovery/queries";
import { getMarketingDeskData } from "./marketing/queries";
import { getAdminIntelligencePageData } from "./intelligence/queries";

const fetchSpy = vi.spyOn(globalThis, "fetch");

afterEach(() => {
  writes.calls.length = 0;
  tables.data = {};
  fetchSpy.mockClear();
});

const selectionRow = (overrides: Record<string, unknown>) => ({
  id: "s1", target_id: "t1", keyword: "fan", category: "home", status: "planned", selection_mode: "deterministic", reason: null, strategy: null,
  deterministic_score: 1, ranking: [], planned_at: new Date().toISOString(), consumed_at: null, import_run_id: null, outcome: null, ...overrides,
});

describe("admin diagnostics reads are read-only and never call providers", () => {
  it("Smart Discovery: a planned selection is displayed, nothing is written or consumed, no network call", async () => {
    tables.data = { discovery_targets: [], discovery_selections: [selectionRow({})], import_runs: [], affiliate_clicks: [], listings: [], deals: [] };

    const data = await getAdminDiscoveryPageData();

    expect(data.status).toBe("ok");
    if (data.status === "ok") {
      expect(data.cycle.status).toBe("WAITING_FOR_ACQUISITION");
      expect(data.planned?.keyword).toBe("fan");
    }
    expect(writes.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Smart Discovery: a consumed selection links its import run and the run summary is read", async () => {
    tables.data = {
      discovery_targets: [],
      discovery_selections: [selectionRow({ status: "consumed", consumed_at: new Date().toISOString(), import_run_id: "run-1", outcome: { kind: "evaluated", result: "weak_or_rejected", persisted: 2, eligible: 1, verified: 1, activated: 0, weakOrRejected: 1, insufficientMarketEvidence: 0, operational: 0, listingIds: [], dealScores: [] } })],
      import_runs: [{ id: "run-1", status: "succeeded", started_at: new Date().toISOString(), items_received: 20, items_processed: 18, metadata: { trigger: "scheduled" } }],
    };

    const data = await getAdminDiscoveryPageData();

    if (data.status !== "ok") throw new Error("expected ok");
    expect(data.cycle.status).toBe("OUTCOME_RECORDED");
    expect(data.cycle.lastConsumed?.importRunId).toBe("run-1");
    expect(data.cycle.lastRun).toMatchObject({ runId: "run-1", trigger: "scheduled", keywordUsed: "fan", received: 20, processed: 18 });
    expect(writes.calls).toEqual([]);
  });

  it("Market Intelligence: stored run summaries are parsed for display; no write, no provider call", async () => {
    const { buildRunDiagnostics, encodeRunDiagnostics } = await import("@/intelligence/run-diagnostics");
    const diagnostics = encodeRunDiagnostics(
      buildRunDiagnostics({ ranAt: new Date(), outcome: "observations_written", productName: "Sharp", modelCode: "AHXP18YMD", queryKey: "k", collected: null, observationsWritten: 2, requests: 20, invocationRequests: 27, hardLimit: 42 })
    );

    tables.data = {
      market_intelligence_state: [{ product_id: "p1", last_attempt_at: new Date().toISOString(), last_success_at: new Date().toISOString(), observation_count: 2, last_result: diagnostics, product: { name: "Sharp" } }],
      market_price_observations: [],
      deals: [],
    };

    const data = await getAdminIntelligencePageData(undefined);
    const proof = Object.fromEntries(data.proof.map((row) => [row.label, row.state]));

    expect(data.runs?.[0].diagnostics?.outcome).toBe("observations_written");
    expect(proof["Independent observation"]).toBe("PASS");
    expect(proof["Fused intelligence"]).toBe("WAITING");
    expect(writes.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("Marketing Desk: read-only — recomputes decisions from stored deals, writes nothing, calls no provider", async () => {
    const intelligence = {
      version: 1, computedAt: new Date().toISOString(), referencePrice: 1199, referenceSource: "market_and_history", confidence: "HIGH", dealConfidence: "HIGH", safeForAutomatedActivation: true, unsafeReasons: [],
      currentPrice: 899, discountVsReferencePct: 25, historicalPosition: "new_90d_low", marketPosition: "below_market_median", marketMedian: 1099, marketLow: 1050, marketRetailerCount: 2, marketObservationCount: 3,
      newestObservationAgeDays: 1, median30d: null, median60d: null, median90d: null, historicalLow90d: null, officialRrp: null, history: { quality: "meaningful", sampleCount: 20, distinctDays: 20, spanDays: 60 },
      contributing: [], ignored: [], rejectedObservations: 0, reasons: [], explanation: { headline: "x", points: [] },
    };
    const now = new Date().toISOString();

    tables.data = {
      deals: [{
        id: "deal-1", status: "active", management_source: "automated", score: 80, current_price: 899, reference_price: 1199, starts_at: now, expires_at: null, created_at: now, reason: { priceIntelligence: intelligence },
        listing: { id: "l1", stock_status: "in_stock", last_seen_at: now, image_url: "https://img", affiliate_url: "https://aff", product_url: "https://p", marketplace: { name: "Senheng" }, merchant: { name: "Senheng" }, product: { id: "p1", name: "Sony WH-1000XM5", slug: "sony", brand: "Sony", image_url: "https://img", category: { name: "Audio" } } },
      }],
      affiliate_clicks: [],
      social_posts: [],
    };

    const data = await getMarketingDeskData();

    expect(data.publishingEnabled).toBe(false);
    expect(data.deals?.[0].plan.decision).toBe("PROMOTE");
    expect(data.deals?.[0].plan.previews.x?.validation.valid).toBe(true);
    expect(data.queued).toEqual([]);
    expect(writes.calls).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
