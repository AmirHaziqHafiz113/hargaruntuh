import { describe, expect, it, vi } from "vitest";

import { createFakeIntelligenceRepo } from "@/test-support/intelligence-fake-repo";

import { REFRESH } from "./config";
import { classifyJobOutcome, identityTextFor, runMarketIntelligenceJob } from "./refresh-job";
import type { RefreshPlan } from "./refresh-repository";
import type { RefreshCandidate } from "./refresh-priority";
import { NOW } from "./test-helpers";

const candidate = (overrides: Partial<RefreshCandidate> = {}): RefreshCandidate => ({ productId: "p1", hasActiveDeal: true, matchesPlannedTarget: false, clicks30d: 0, discoveredAt: null, lastObservationAt: null, lastAttemptAt: null, consecutiveFailures: 0, ...overrides });
const plan = (candidates: RefreshCandidate[]): RefreshPlan => ({ candidates, products: new Map(candidates.map((c) => [c.productId, { id: c.productId, name: `Product ${c.productId}`, brand: "x" }])), states: new Map() });
const refreshRepo = (value: RefreshPlan | null) => ({ loadRefreshPlan: vi.fn(async () => value) }) as unknown as typeof import("./refresh-repository");

describe("market intelligence refresh job", () => {
  it("refreshes the highest-priority due product and records a successful attempt", async () => {
    const repo = createFakeIntelligenceRepo();
    const acquire = vi.fn(async () => ({ ok: true, stored: 3, label: "refreshed" }));

    const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate(), candidate({ productId: "p2", hasActiveDeal: false })])), acquire, now: NOW });

    expect(result).toEqual({ status: "refreshed", productId: "p1", observationsStored: 3, interest: "active_deal" });
    expect(acquire).toHaveBeenCalledTimes(1);
    expect(repo.state.attempts).toEqual([{ productId: "p1", ok: true, label: "refreshed", observationCount: 3 }]);
  });

  it("nothing due -> no acquisition (no Tavily/retailer/AI spend)", async () => {
    const repo = createFakeIntelligenceRepo();
    const acquire = vi.fn();

    const fresh = candidate({ lastObservationAt: NOW.toISOString() });

    expect(await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([fresh])), acquire, now: NOW })).toEqual({ status: "skipped", reason: "nothing_due" });
    expect(acquire).not.toHaveBeenCalled();
  });

  it("the daily cap bounds credit spend", async () => {
    const repo = createFakeIntelligenceRepo();

    for (let i = 0; i < REFRESH.MAX_JOBS_PER_DAY; i += 1) repo.state.attempts.push({ productId: `p${i}`, ok: true, label: "refreshed", observationCount: 1 });

    const acquire = vi.fn();

    expect(await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire, now: NOW })).toEqual({ status: "skipped", reason: "daily_cap" });
    expect(acquire).not.toHaveBeenCalled();
  });

  it("an acquisition failure/outage records a FAILED attempt (back-off) and throws nothing — it never touches a deal", async () => {
    const repo = createFakeIntelligenceRepo();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const result = await runMarketIntelligenceJob({
      repo,
      refreshRepo: refreshRepo(plan([candidate()])),
      acquire: async () => {
        throw new Error("tavily down");
      },
      now: NOW,
    });

    expect(result).toEqual({ status: "failed", productId: "p1", label: "error" });
    expect(repo.state.attempts[0]).toMatchObject({ ok: false, label: "error" });
  });

  it("'no evidence found' is a failed attempt with back-off, not a verdict about the product", async () => {
    const repo = createFakeIntelligenceRepo();

    const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire: async () => ({ ok: false, stored: 0, label: "no_evidence_found" }), now: NOW });

    expect(result).toMatchObject({ status: "failed", label: "no_evidence_found" });
  });

  it("a product without a confident identity is skipped (and recorded, so it backs off)", async () => {
    const repo = createFakeIntelligenceRepo();

    expect(await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire: async () => ({ ok: false, stored: 0, label: "no_identity" }), now: NOW })).toEqual({ status: "skipped", reason: "no_identity" });
    expect(repo.state.attempts).toHaveLength(1);
  });

  it("an unavailable plan or store does nothing and spends nothing", async () => {
    const repo = createFakeIntelligenceRepo();
    const acquire = vi.fn();

    expect(await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(null), acquire, now: NOW })).toEqual({ status: "skipped", reason: "unavailable" });

    repo.state.unavailable = true;

    expect(await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire, now: NOW })).toEqual({ status: "skipped", reason: "unavailable" });
    expect(acquire).not.toHaveBeenCalled();
  });

  it("the planned Smart Discovery target raises a matching product's priority", async () => {
    const repo = createFakeIntelligenceRepo();
    const acquire = vi.fn(async (_product: { id: string; name: string; brand: string | null }) => ({ ok: true, stored: 1, label: "refreshed" }));

    await runMarketIntelligenceJob({
      repo,
      refreshRepo: refreshRepo(plan([candidate({ productId: "plain", hasActiveDeal: false }), candidate({ productId: "planned", hasActiveDeal: false, matchesPlannedTarget: true })])),
      plannedKeyword: async () => "power bank",
      acquire,
      now: NOW,
    });

    expect(acquire.mock.calls[0][0]).toMatchObject({ id: "planned" });
  });

  describe("identity-aware selection (no_identity is rejected BEFORE acquisition, safety rules unchanged)", () => {
    const named = (candidates: RefreshCandidate[], names: Record<string, string>): RefreshPlan => ({
      candidates,
      products: new Map(candidates.map((c) => [c.productId, { id: c.productId, name: names[c.productId] ?? c.productId, brand: null }])),
      states: new Map(),
    });
    const ready = (product: { name: string }) => product.name.startsWith("Sony");

    it("prefers a lower-priority identity-ready product over a higher-priority one that could only fail with no_identity", async () => {
      const repo = createFakeIntelligenceRepo();
      const acquire = vi.fn(async () => ({ ok: true, stored: 2, label: "refreshed" }));
      const candidates = [candidate({ productId: "vague" }), candidate({ productId: "sony", hasActiveDeal: false })];

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(named(candidates, { vague: "Cool Gadget", sony: "Sony WH-1000XM5" })), acquire, identityReady: ready, now: NOW });

      expect(result).toMatchObject({ status: "refreshed", productId: "sony" });
      expect(acquire).toHaveBeenCalledTimes(1);
    });

    it("no identity-ready candidate: skips as no_identity with NO acquisition and NO attempt write (no back-off row, one request fewer)", async () => {
      const repo = createFakeIntelligenceRepo();
      const acquire = vi.fn();

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(named([candidate({ productId: "vague" })], { vague: "Cool Gadget" })), acquire, identityReady: ready, now: NOW });

      expect(result).toEqual({ status: "skipped", reason: "no_identity" });
      expect(acquire).not.toHaveBeenCalled();
      expect(repo.state.attempts).toEqual([]);
    });

    it("the real identity rule is applied by default with the default acquisition: an untitled/ambiguous product never reaches Tavily", async () => {
      const repo = createFakeIntelligenceRepo();

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(named([candidate({ productId: "vague" })], { vague: "Cool Gadget" })), now: NOW });

      expect(result).toEqual({ status: "skipped", reason: "no_identity" });
    });

    it("scans beyond the first 10 ranked candidates: an identity-ready product ranked 12th is still selected", async () => {
      const repo = createFakeIntelligenceRepo();
      const acquire = vi.fn(async () => ({ ok: true, stored: 1, label: "refreshed" }));
      const vague = Array.from({ length: 11 }, (_, i) => candidate({ productId: `v${i}`, clicks30d: 100, hasActiveDeal: false }));
      const candidates = [...vague, candidate({ productId: "sony", hasActiveDeal: false, clicks30d: 0 })];
      const names: Record<string, string> = { sony: "Sony WH-1000XM5" };

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(named(candidates, names)), acquire, now: NOW, identityReady: ready });

      expect(result).toMatchObject({ status: "refreshed", productId: "sony" });
    });

    it("a stored canonical brand completes a title that omits it (default identity rule), and a vague title stays rejected", async () => {
      expect(identityTextFor({ name: "WH-1000XM5 Headphones", brand: "Sony" })).toBe("Sony WH-1000XM5 Headphones");
      expect(identityTextFor({ name: "Sony WH-1000XM5", brand: "sony" })).toBe("Sony WH-1000XM5");
      expect(identityTextFor({ name: "Cool Gadget", brand: null })).toBe("Cool Gadget");

      const { extractShopeeProductIdentity } = await import("@/shopee/product-identity");
      const { buildQueryKey } = await import("./query-key");
      const realRule = (p: { name: string; brand: string | null }) => {
        const id = extractShopeeProductIdentity(identityTextFor(p));

        return buildQueryKey(id) !== null;
      };
      const repo = createFakeIntelligenceRepo();
      const acquire = vi.fn(async () => ({ ok: true, stored: 1, label: "refreshed" }));
      const stored: RefreshPlan = {
        candidates: [candidate({ productId: "vague" }), candidate({ productId: "stored", hasActiveDeal: false })],
        products: new Map([
          ["vague", { id: "vague", name: "Cool Gadget", brand: null }],
          ["stored", { id: "stored", name: "WH-1000XM5 Headphones", brand: "Sony" }],
        ]),
        states: new Map(),
      };

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(stored), acquire, now: NOW, identityReady: realRule });

      expect(result).toMatchObject({ status: "refreshed", productId: "stored" });
    });

    it("an identity failure reported by acquisition itself (injected) still records safely and is no_identity", async () => {
      const repo = createFakeIntelligenceRepo();

      const result = await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire: async () => ({ ok: false, stored: 0, label: "no_identity" }), now: NOW });

      expect(result).toEqual({ status: "skipped", reason: "no_identity" });
    });
  });

  describe("outcome labels", () => {
    it("maps every result to one observability label", () => {
      expect(classifyJobOutcome({ status: "skipped", reason: "nothing_due" })).toBe("no_candidate");
      expect(classifyJobOutcome({ status: "skipped", reason: "no_identity" })).toBe("no_identity");
      expect(classifyJobOutcome({ status: "skipped", reason: "daily_cap" })).toBe("daily_cap");
      expect(classifyJobOutcome({ status: "skipped", reason: "unavailable" })).toBe("unavailable");
      expect(classifyJobOutcome({ status: "refreshed", productId: "p", observationsStored: 2, interest: "active_deal" })).toBe("observations_written");
      expect(classifyJobOutcome({ status: "failed", productId: "p", label: "no_evidence_found" })).toBe("no_usable_evidence");
      expect(classifyJobOutcome({ status: "failed", productId: "p", label: "error" })).toBe("provider_failure");
    });

    it("logs refresh_attempted right before acquisition starts, and not at all when nothing is attempted", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      const repo = createFakeIntelligenceRepo();

      await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([candidate()])), acquire: async () => ({ ok: true, stored: 1, label: "refreshed" }), now: NOW });
      expect(log).toHaveBeenCalledWith("[intelligence] outcome=refresh_attempted");

      log.mockClear();
      await runMarketIntelligenceJob({ repo, refreshRepo: refreshRepo(plan([])), acquire: vi.fn(), now: NOW });
      expect(log).not.toHaveBeenCalled();
    });
  });
});

describe("query key with an explicit model code", () => {
  it("different codes behind the same leading words never share a key; no-code keys are unchanged", async () => {
    const { buildQueryKey } = await import("./query-key");
    const base = { brand: "sharp", model: "J-Tech Inverter Plasmacluster Air Conditioner 2.0HP", variant: null };

    expect(buildQueryKey({ ...base, modelNumber: "AHXP18YMD" })).not.toBe(buildQueryKey({ ...base, modelNumber: "AHXP13YMD" }));
    expect(buildQueryKey({ ...base, modelNumber: "WH-1000XM6" })).toBe(buildQueryKey({ ...base, modelNumber: "wh 1000xm6" }));
    expect(buildQueryKey(base)).toBe("sharp|j tech inverter plasmacluster air conditioner 2 0hp|");
  });
});

describe("inline bridge: fresh observations refresh the product's deal snapshot", () => {
  const plan1: RefreshPlan = {
    candidates: [{ productId: "p1", hasActiveDeal: true, matchesPlannedTarget: false, clicks30d: 0, discoveredAt: null, lastObservationAt: null, lastAttemptAt: null, consecutiveFailures: 0 }],
    products: new Map([["p1", { id: "p1", name: "Sony WH-1000XM5", brand: "Sony" }]]),
    states: new Map(),
  };
  const repoFor = { loadRefreshPlan: vi.fn(async () => plan1) } as unknown as typeof import("./refresh-repository");

  it("reconciles that product after observations are written and records how many snapshots it refreshed", async () => {
    const repo = createFakeIntelligenceRepo();
    const reconcile = vi.fn(async () => ({ updated: 1 }));

    await runMarketIntelligenceJob({ repo, refreshRepo: repoFor, now: NOW, identityReady: () => true, acquire: async () => ({ ok: true, stored: 2, label: "refreshed" }), reconcile });

    expect(reconcile).toHaveBeenCalledWith("p1");
    expect(JSON.parse(repo.state.diagnostics[0])).toMatchObject({ outcome: "observations_written", snapshotsUpdated: 1 });
  });

  it("does nothing when no evidence was written, and a reconcile failure never fails the run", async () => {
    const repo = createFakeIntelligenceRepo();
    const reconcile = vi.fn(async () => ({ updated: 1 }));

    await runMarketIntelligenceJob({ repo, refreshRepo: repoFor, now: NOW, identityReady: () => true, acquire: async () => ({ ok: false, stored: 0, label: "no_evidence_found" }), reconcile });
    expect(reconcile).not.toHaveBeenCalled();

    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const result = await runMarketIntelligenceJob({ repo, refreshRepo: repoFor, now: NOW, identityReady: () => true, acquire: async () => ({ ok: true, stored: 1, label: "refreshed" }), reconcile: async () => { throw new Error("db"); } });

    expect(result).toMatchObject({ status: "refreshed" });
  });
});
