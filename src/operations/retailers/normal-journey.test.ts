/**
 * Step 0 Parts 24/25/26 — integration-style tests for the ONE normal Admin
 * journey ("Add Retailer" -> Cheapskit handles everything automatically)
 * and its failure/delete/restore variants. Composes onboardRetailer +
 * scanRetailerForDeals exactly the way the real admin actions do
 * (src/lib/admin/retailers/actions.ts + AddRetailerButton's ScanningPhase),
 * proving the SEAM between onboarding and scanning — not re-proving each
 * module's own internals, which are already independently covered by
 * onboard.test.ts / discover.test.ts / run-retailer-scout.test.ts /
 * scan.test.ts / manage-actions.test.ts.
 *
 * discoverRetailerSite and runRetailerScout are mocked at the SAME
 * boundary scan.test.ts already uses (they are each proven correct in
 * their own dedicated suites) — this file's job is proving the ORDER and
 * DATA FLOW across onboarding -> discovery -> Scout -> registration -> a
 * source with zero further Admin action needed, plus the archive/restore/
 * delete lifecycle around it.
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeMarketplace {
  id: string;
  slug: string;
  website_url: string | null;
  name: string;
}

interface FakeDataSource {
  id: string;
  slug: string;
  name: string;
  source_type: string;
  is_active: boolean;
  configuration: Record<string, unknown>;
  schedule_enabled?: boolean;
}

const { fromSpy, insertDataSourceSpy, state } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  insertDataSourceSpy: vi.fn(),
  state: {
    marketplaces: [] as FakeMarketplace[],
    dataSources: [] as FakeDataSource[],
    nextMarketplaceId: 1,
    nextDataSourceId: 1,
  },
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

const { runRetailerDiscoveryMock, runRetailerScoutMock } = vi.hoisted(() => ({
  runRetailerDiscoveryMock: vi.fn(),
  runRetailerScoutMock: vi.fn(),
}));

vi.mock("./discovery-runner", () => ({ runRetailerDiscovery: runRetailerDiscoveryMock }));
vi.mock("@/ai/retailer-scout/run-retailer-scout", () => ({ runRetailerScout: runRetailerScoutMock }));

import { onboardRetailer } from "./onboard";
import { scanRetailerForDeals } from "./scan";
import { setRetailerActive } from "./update";

const DISCOVERY_RESULT = {
  pagesDiscovered: 18,
  pagesInserted: 18,
  pagesUpdated: 0,
  blockedByRobots: 0,
  productCandidates: 10,
  categoryCandidates: 3,
  saleCandidates: 1,
  rootScopeUrlsSeen: 18,
  rootScopeUrlsAccepted: 18,
  rootScopeUrlsRejected: 0,
  requestsUsed: 10,
  discoveryDeferred: false,
  errors: [],
};

function resetState() {
  state.marketplaces = [];
  state.dataSources = [];
  state.nextMarketplaceId = 1;
  state.nextDataSourceId = 1;
}

function installFakeSupabase() {
  fromSpy.mockImplementation((table: string) => {
    if (table === "marketplaces") {
      return {
        select: () => ({
          eq: (_col: string, slug: string) => ({
            maybeSingle: () => {
              const row = state.marketplaces.find((m) => m.slug === slug);

              return Promise.resolve({ data: row ? { id: row.id, website_url: row.website_url } : null, error: null });
            },
          }),
        }),
        insert: (payload: Record<string, unknown>) => ({
          select: () => ({
            single: () => {
              const id = `mkt-${state.nextMarketplaceId++}`;

              state.marketplaces.push({
                id,
                slug: payload.slug as string,
                website_url: payload.website_url as string | null,
                name: payload.name as string,
              });

              return Promise.resolve({ data: { id }, error: null });
            },
          }),
        }),
      };
    }

    if (table === "data_sources") {
      return {
        select: (cols: string) => ({
          eq: (col: string, value: string) => ({
            maybeSingle: () => {
              const row = col === "slug" ? state.dataSources.find((d) => d.slug === value) : state.dataSources.find((d) => d.id === value);

              if (!row) return Promise.resolve({ data: null, error: null });

              if (cols.includes("configuration")) {
                return Promise.resolve({ data: { id: row.id, source_type: row.source_type, configuration: row.configuration }, error: null });
              }

              return Promise.resolve({ data: { id: row.id, name: row.name }, error: null });
            },
          }),
        }),
        insert: (payload: Record<string, unknown>) => {
          insertDataSourceSpy(payload);

          return {
            select: () => ({
              single: () => {
                const id = `src-${state.nextDataSourceId++}`;

                state.dataSources.push({
                  id,
                  slug: payload.slug as string,
                  name: payload.name as string,
                  source_type: payload.source_type as string,
                  is_active: payload.is_active as boolean,
                  configuration: payload.configuration as Record<string, unknown>,
                });

                return Promise.resolve({ data: { id }, error: null });
              },
            }),
          };
        },
        update: (payload: Record<string, unknown>) => ({
          eq: (_col: string, id: string) => {
            const row = state.dataSources.find((d) => d.id === id);

            if (row) Object.assign(row, payload);

            return Promise.resolve({ error: null });
          },
        }),
      };
    }

    throw new Error(`unexpected table: ${table}`);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetState();
  installFakeSupabase();
});

describe("Step 0 Part 24 — the normal Admin journey needs ONLY Add Retailer", () => {
  it("create -> active, legacy schedule OFF, discovery+Scout run, a WATCH verdict above threshold registers, no further Admin action required", async () => {
    const onboardResult = await onboardRetailer({ name: "Test Retailer", rootUrl: "https://retailer.example/my/" });

    expect(onboardResult.status).toBe("created");
    if (onboardResult.status !== "created") return;

    // source exists + active
    const createdSource = state.dataSources.find((d) => d.id === onboardResult.dataSourceId);
    expect(createdSource?.is_active).toBe(true);
    // old catalogue schedule OFF — onboarding never sets schedule_enabled at
    // all (column default is false; see onboard.test.ts's own coverage of
    // this), and the insert payload proves it was never touched here either.
    expect(insertDataSourceSpy).toHaveBeenCalledWith(expect.not.objectContaining({ schedule_enabled: expect.anything() }));

    // discovery runs, Scout runs, WATCH >= threshold + deterministic pass -> registered
    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({
      status: "ok",
      result: {
        candidatesAnalyzed: 18,
        candidatesDeferred: 0,
        budgetLimited: false,
        verdicts: [{ url: "https://retailer.example/my/hot-deals/", verdict: "WATCH", confidence: 90, reason: "real deal hub" }],
        registered: 1,
        failedFinalQualification: 0,
        registrationFailed: 0,
        usage: { aiProvider: "deepseek", aiModel: "deepseek-v4-flash", aiCalls: 1, inputTokens: 1, outputTokens: 1, latencyMs: 1 },
      },
    });

    const scanResult = await scanRetailerForDeals(onboardResult.dataSourceId);

    expect(runRetailerDiscoveryMock).toHaveBeenCalledTimes(1);
    expect(runRetailerDiscoveryMock.mock.calls[0][0]).toBe(onboardResult.dataSourceId);
    expect(runRetailerScoutMock).toHaveBeenCalledTimes(1);
    expect(runRetailerScoutMock.mock.calls[0][0]).toBe(onboardResult.dataSourceId);
    expect(scanResult).toEqual({
      status: "ok",
      result: {
        discovery: DISCOVERY_RESULT,
        candidatesAnalyzed: 18,
        candidatesDeferred: 0,
        dealPagesRegistered: 1,
        verdicts: [{ url: "https://retailer.example/my/hot-deals/", verdict: "WATCH", confidence: 90, reason: "real deal hub" }],
        budgetLimited: false,
        aiProvider: "deepseek",
        aiModel: "deepseek-v4-flash",
      },
    });

    // "watching requires no further Admin action" — actual watch-target
    // registration (upsertVerifiedWatchTargets -> page_type='sale') is
    // runRetailerScout's OWN, separately-tested responsibility
    // (run-retailer-scout.test.ts's "WATCH + high confidence + deterministic
    // pass -> registered" case) — nothing in this journey calls
    // Enable Schedule, Collect Products, or Add Watch URL at any point.
  });
});

describe("Step 0 Part 25 — failure journey: DeepSeek unavailable never rolls back the retailer", () => {
  it("source remains created; scan reports a retryable AI-unavailable outcome, not a hard failure", async () => {
    const onboardResult = await onboardRetailer({ name: "Test Retailer", rootUrl: "https://retailer.example/my/" });

    expect(onboardResult.status).toBe("created");
    if (onboardResult.status !== "created") return;

    runRetailerDiscoveryMock.mockResolvedValue({ status: "ok", result: DISCOVERY_RESULT });
    runRetailerScoutMock.mockResolvedValue({ status: "ai_not_configured" });

    const scanResult = await scanRetailerForDeals(onboardResult.dataSourceId);

    expect(scanResult).toEqual({ status: "ai_unavailable", reason: "not_configured", discovery: DISCOVERY_RESULT });

    // The source row itself was never touched by the failed scan.
    const source = state.dataSources.find((d) => d.id === onboardResult.dataSourceId);
    expect(source?.is_active).toBe(true);
  });
});

describe("Step 0 Part 26 — delete/restore lifecycle, no hard DB delete", () => {
  it("delete (deactivate) removes from the active set without destroying the row; restore reactivates and rescans", async () => {
    const onboardResult = await onboardRetailer({ name: "Test Retailer", rootUrl: "https://retailer.example/my/" });

    expect(onboardResult.status).toBe("created");
    if (onboardResult.status !== "created") return;

    const deactivateResult = await setRetailerActive(onboardResult.dataSourceId, false);

    expect(deactivateResult).toEqual({ status: "ok" });
    // The row still exists — a hard delete would remove it from this array entirely.
    const afterDelete = state.dataSources.find((d) => d.id === onboardResult.dataSourceId);
    expect(afterDelete).toBeDefined();
    expect(afterDelete?.is_active).toBe(false);

    const restoreResult = await setRetailerActive(onboardResult.dataSourceId, true);

    expect(restoreResult).toEqual({ status: "ok" });
    const afterRestore = state.dataSources.find((d) => d.id === onboardResult.dataSourceId);
    expect(afterRestore?.is_active).toBe(true);

    // Restore's own caller (reactivateRetailerAction) is what triggers the
    // rescan (manage-actions.test.ts's own coverage) — setRetailerActive
    // itself is the pure state-flip half of that flow.
  });
});
