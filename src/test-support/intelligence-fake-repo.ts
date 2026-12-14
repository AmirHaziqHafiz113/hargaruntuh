import type { IntelligenceState, NewObservationRow, StoredObservation } from "@/intelligence/repository";
import type { PricePoint } from "@/intelligence/types";

/** In-memory stand-in for src/intelligence/repository.ts (observation upsert dedupes on query_key+url+observed_day like the real unique index). */
export function createFakeIntelligenceRepo(seed: { observations?: StoredObservation[]; states?: IntelligenceState[]; history?: Record<string, PricePoint[]> } = {}) {
  const state = {
    rows: [] as NewObservationRow[],
    stored: [...(seed.observations ?? [])],
    states: new Map((seed.states ?? []).map((item) => [item.productId, item])),
    attempts: [] as Array<{ productId: string; ok: boolean; label: string; observationCount: number }>,
    /** Run summaries stored alongside attempts (what lands in last_result). */
    diagnostics: [] as string[],
    upserts: 0,
    reads: 0,
    deleted: 0,
    backfilled: [] as string[],
    unavailable: false,
  };

  const repo = {
    state,
    loadObservationsByKey: async (queryKey: string) => {
      state.reads += 1;

      if (state.unavailable) return null;

      return state.stored.filter((row) => row.queryKey === queryKey);
    },
    upsertObservations: async (rows: readonly NewObservationRow[]) => {
      state.upserts += 1;

      if (state.unavailable) return false;

      for (const row of rows) {
        const existing = state.rows.findIndex((candidate) => candidate.query_key === row.query_key && candidate.url === row.url && candidate.observed_day === row.observed_day);

        if (existing >= 0) state.rows[existing] = row;
        else state.rows.push(row);
      }

      return true;
    },
    loadListingPricePoints: async (listingId: string) => (state.unavailable ? null : (seed.history?.[listingId] ?? [])),
    loadStates: async (productIds: readonly string[]) => (state.unavailable ? null : new Map(productIds.filter((id) => state.states.has(id)).map((id) => [id, state.states.get(id)!]))),
    countAttemptsSince: async () => (state.unavailable ? null : state.attempts.length),
    recordAttempt: async (_previous: IntelligenceState | undefined, productId: string, result: { ok: boolean; label: string; observationCount: number; diagnostics?: string }) => {
      const { diagnostics, ...attempt } = result;

      state.attempts.push({ productId, ...attempt });
      if (diagnostics) state.diagnostics.push(diagnostics);

      return true;
    },
    markBackfilled: async (productIds: readonly string[]) => {
      state.backfilled.push(...productIds);

      for (const productId of productIds) {
        state.states.set(productId, { productId, lastAttemptAt: "", lastSuccessAt: null, attempts: 0, consecutiveFailures: 0, lastResult: "backfilled", observationCount: 0 });
      }

      return true;
    },
    deleteExpiredObservations: async () => {
      state.deleted += 1;

      return 0;
    },
  };

  return repo as unknown as typeof import("@/intelligence/repository") & { state: typeof state };
}

export function storedObservation(overrides: Partial<StoredObservation> & { hostname: string; price: number }): StoredObservation {
  return {
    id: 1,
    queryKey: "key",
    productId: null,
    listingId: null,
    merchantName: overrides.hostname,
    sourceType: "ESTABLISHED_RETAILER",
    productTitle: "Razer Barracuda X Wireless Gaming Headset",
    url: `https://${overrides.hostname}/p`,
    availability: "in_stock",
    identityConfidence: "HIGH",
    variantSafety: "exact_variant",
    observedAt: new Date().toISOString(),
    isOfficialRrp: false,
    evidenceSource: "retail_acquisition",
    expiresAt: new Date(Date.now() + 14 * 86_400_000).toISOString(),
    ...overrides,
  };
}
