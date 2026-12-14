/**
 * The market-intelligence refresh job: ordinary scheduled work that keeps persisted retailer/RRP observations fresh
 * for the products that matter, so the Shopee acquisition invocation can READ evidence instead of fetching it.
 *
 * One product per run, chosen by refresh-priority.ts (interest raises priority and shortens the TTL; recent failures
 * back off). Acquisition reuses the existing bounded retail-benchmark provider (Tavily URL discovery, deterministic
 * matching, DeepSeek only for genuinely ambiguous titles — no AI is used for any statistic) with a hard request
 * allowance (REFRESH.JOB_REQUEST_LIMIT) on top of the invocation's shared budget; accepted observations are
 * persisted and the attempt recorded. An outage records a failed attempt (back-off) — it never touches any deal.
 * Retention and the DB-only backfill from stored deal evidence ride along on the same ticks.
 */

import "server-only";

import { runWithDiscoverySink } from "@/shopee/market/retail-discovery/diagnostics";
import { FREE_PLAN_ENVELOPE, getRequestMeter } from "@/lib/observability/request-meter";

import { REFRESH } from "./config";
import { backfillObservationsFromDeals } from "./backfill";
import { chooseRefreshCandidates } from "./refresh-priority";
import { identityTextFor } from "./identity-text";
import { buildQueryKey } from "./query-key";
import { buildRunDiagnostics, createRunCollector, encodeRunDiagnostics, type RunCollector } from "./run-diagnostics";

type Repo = typeof import("./repository");
type RefreshRepo = typeof import("./refresh-repository");
type RefreshProduct = { id: string; name: string; brand: string | null };

export type RefreshJobResult =
  | { status: "skipped"; reason: "daily_cap" | "nothing_due" | "unavailable" | "no_identity" }
  | { status: "refreshed"; productId: string; observationsStored: number; interest: string }
  | { status: "failed"; productId: string; label: string };

/** Why a run ended, in the words `wrangler tail` should show (see classifyJobOutcome). */
export type RefreshJobOutcome =
  | "no_candidate"
  | "no_identity"
  | "refresh_attempted"
  | "observations_written"
  | "no_usable_evidence"
  | "provider_failure"
  | "daily_cap"
  | "unavailable";

/** Maps a job result to the single observability label. `refresh_attempted` is logged separately, right before acquisition starts. */
export function classifyJobOutcome(result: RefreshJobResult): Exclude<RefreshJobOutcome, "refresh_attempted"> {
  if (result.status === "refreshed") return "observations_written";

  if (result.status === "failed") return result.label === "no_evidence_found" ? "no_usable_evidence" : "provider_failure";

  switch (result.reason) {
    case "nothing_due":
      return "no_candidate";
    case "no_identity":
      return "no_identity";
    case "daily_cap":
      return "daily_cap";
    default:
      return "unavailable";
  }
}

export interface AcquireOutcome {
  ok: boolean;
  stored: number;
  label: string;
  /** Counts gathered from the acquisition's own diagnostics (absent for an injected/failed acquisition). */
  collected?: ReturnType<RunCollector["snapshot"]>;
  modelCode?: string | null;
  queryKey?: string | null;
}

export interface RefreshJobDeps {
  repo?: Repo;
  /**
   * Cheap, request-free check that a product's NAME already yields enough identity (brand + model) for a safe query key.
   * Used to prefer identity-ready candidates; when omitted it is only applied together with the default acquisition.
   */
  identityReady?: (product: { id: string; name: string; brand: string | null }) => boolean;
  refreshRepo?: RefreshRepo;
  plannedKeyword?: () => Promise<string | null>;
  /** Live acquisition + persistence for one product; injectable so tests never touch the network. */
  acquire?: (product: { id: string; name: string; brand: string | null }) => Promise<AcquireOutcome>;
  /**
   * Inline bridge: after observations are written, refresh the intelligence snapshot of this product's active deal(s)
   * from stored evidence (database only). Defaults to the real reconciliation together with the default acquisition.
   */
  reconcile?: (productId: string) => Promise<{ updated: number }>;
  now?: Date;
}

/** Inline bridge: ONE active deal. Literals (not imported) so this module never statically reaches the fusion graph; pinned by a test. */
export const INLINE_RECONCILE_BATCH = 1;
/** deals(1) + observations(1) + history & write for the single deal. */
export const INLINE_RECONCILE_COST = 4;

async function defaultReconcile(productId: string): Promise<{ updated: number }> {
  const { reconcileDealSnapshots } = await import("./reconcile");
  // Lazy: the fusion/reconciliation graph is loaded only here, after observations were actually written.
  const result = await reconcileDealSnapshots({ productId, batch: INLINE_RECONCILE_BATCH });

  return { updated: result.updated };
}

async function defaultAcquire(product: { id: string; name: string; brand: string | null }): Promise<AcquireOutcome> {
  const [{ extractShopeeProductIdentity }, { createBoundedMalaysiaRetailBenchmarkProvider }, { fetchCachedMarketObservations, persistAcceptedObservations }] = await Promise.all([
    import("@/shopee/product-identity"),
    import("@/shopee/market/bounded-retail-benchmark"),
    import("./cached-observations"),
  ]);
  const identity = extractShopeeProductIdentity(identityTextFor(product));
  const query = { brand: identity.brand, model: identity.model, variant: identity.variant, modelNumber: identity.modelNumber, shopeeTitle: product.name, possibleBrand: identity.possibleBrand, possibleModel: identity.possibleModel };

  const queryKey = buildQueryKey(query);

  if (!queryKey) {
    return { ok: false, stored: 0, label: "no_identity" };
  }

  // A fixed allowance, independent of any meter: the job's own worst case is bounded by construction.
  const bounded = createBoundedMalaysiaRetailBenchmarkProvider(REFRESH.JOB_REQUEST_LIMIT, { fetchCached: fetchCachedMarketObservations }, { meter: null });
  const collector = createRunCollector();
  const result = await runWithDiscoverySink(collector.sink, () => bounded.provider.fetchObservations(query));
  const external = result.observations.filter((observation) => observation.sourceType !== "MARKETPLACE");
  const saved = await persistAcceptedObservations(query, external, { productId: product.id });

  return {
    ok: external.length > 0 && saved,
    stored: external.length,
    label: external.length > 0 ? "refreshed" : "no_evidence_found",
    collected: collector.snapshot(),
    modelCode: identity.modelNumber,
    queryKey,
  };
}

/** The exact identity rule defaultAcquire applies (extract from the title, then require a usable query key) — evaluated up front. */
async function loadDefaultIdentityReady(): Promise<NonNullable<RefreshJobDeps["identityReady"]>> {
  const { extractShopeeProductIdentity } = await import("@/shopee/product-identity");

  return (product) => {
    const identity = extractShopeeProductIdentity(identityTextFor(product));

    const query = { brand: identity.brand, model: identity.model, variant: identity.variant, modelNumber: identity.modelNumber, shopeeTitle: product.name, possibleBrand: identity.possibleBrand, possibleModel: identity.possibleModel };

    return buildQueryKey(query) !== null;
  };
}

export async function runMarketIntelligenceJob(deps: RefreshJobDeps = {}): Promise<RefreshJobResult> {
  const now = deps.now ?? new Date();
  const repo = deps.repo ?? (await import("./repository"));
  const refreshRepo = deps.refreshRepo ?? (await import("./refresh-repository"));

  const attempts = await repo.countAttemptsSince(new Date(now.getTime() - 24 * 3_600_000).toISOString());

  if (attempts === null) return { status: "skipped", reason: "unavailable" };
  if (attempts >= REFRESH.MAX_JOBS_PER_DAY) return { status: "skipped", reason: "daily_cap" };

  const plannedKeyword = (await deps.plannedKeyword?.()) ?? null;
  const plan = await refreshRepo.loadRefreshPlan(now, plannedKeyword);

  if (!plan) return { status: "skipped", reason: "unavailable" };

  // Rank a few due candidates, then take the first whose stored identity is already sufficient. A product that cannot
  // produce a safe query key is skipped HERE — before any acquisition work and without an attempt row — instead of being
  // selected and rejected afterwards. Identity rules are unchanged: nothing is guessed and no AI is used to make one.
  // Every due candidate is scanned (identity is pure string work on rows already loaded — zero requests), still in
  // priority order, so the highest-interest identity-ready product wins even when the top-ranked ones are vague.
  const ranked = chooseRefreshCandidates(plan.candidates, now, plan.candidates.length);

  if (ranked.length === 0) return { status: "skipped", reason: "nothing_due" };

  const identityReady = deps.identityReady ?? (deps.acquire ? undefined : await loadDefaultIdentityReady());
  let choice: (typeof ranked)[number] | undefined;
  let product: RefreshProduct | undefined;

  for (const candidate of ranked) {
    const found = plan.products.get(candidate.productId);

    if (!found || (identityReady && !identityReady(found))) continue;

    choice = candidate;
    product = found;

    break;
  }

  if (!choice || !product) {
    const loaded = ranked.filter((candidate) => plan.products.has(candidate.productId)).length;

    console.log(`[intelligence] outcome=no_identity candidatesLoaded=${plan.candidates.length} due=${ranked.length} identityReady=0 checked=${loaded}`);

    return { status: "skipped", reason: identityReady && ranked.some((candidate) => plan.products.has(candidate.productId)) ? "no_identity" : "nothing_due" };
  }

  console.log("[intelligence] outcome=refresh_attempted");

  const acquire = deps.acquire ?? defaultAcquire;
  let outcome: AcquireOutcome;
  const meter = getRequestMeter();
  const requestsBefore = meter?.count ?? null;

  try {
    outcome = await acquire(product);
  } catch (error) {
    console.warn("[intelligence] refresh acquisition failed:", error instanceof Error ? error.message : "unknown error");
    outcome = { ok: false, stored: 0, label: "error" };
  }

  // Bridge fresh evidence into the product's active deal(s). Database only; skipped unless it fits the real envelope.
  let snapshotsUpdated: number | undefined;
  const reconcile = deps.reconcile ?? (deps.acquire ? undefined : defaultReconcile);

  if (outcome.ok && outcome.stored > 0 && reconcile && (!meter || meter.count + INLINE_RECONCILE_COST + 2 <= FREE_PLAN_ENVELOPE)) {
    try {
      snapshotsUpdated = (await reconcile(product.id)).updated;
    } catch (error) {
      console.warn("[intelligence] snapshot reconciliation failed:", error instanceof Error ? error.message : "unknown error");
    }
  }

  // The run summary rides on the attempt upsert that was happening anyway: no additional request.
  const label = outcome.ok ? "observations_written" : outcome.label === "no_evidence_found" ? "no_usable_evidence" : outcome.label === "no_identity" ? "no_identity" : "provider_failure";
  const diagnostics = encodeRunDiagnostics(
    buildRunDiagnostics({
      ranAt: now,
      outcome: label,
      productName: product.name,
      modelCode: outcome.modelCode ?? null,
      queryKey: outcome.queryKey ?? null,
      collected: outcome.collected ?? null,
      observationsWritten: outcome.ok ? outcome.stored : 0,
      requests: meter && requestsBefore !== null ? meter.count - requestsBefore : null,
      invocationRequests: meter?.count ?? null,
      hardLimit: FREE_PLAN_ENVELOPE,
      snapshotsUpdated,
    })
  );

  await repo.recordAttempt(plan.states?.get(product.id), product.id, { ok: outcome.ok, label: outcome.label, observationCount: outcome.stored, diagnostics }, now);

  if (outcome.label === "no_identity") return { status: "skipped", reason: "no_identity" };

  return outcome.ok ? { status: "refreshed", productId: product.id, observationsStored: outcome.stored, interest: choice.interest } : { status: "failed", productId: product.id, label: outcome.label };
}

export { backfillObservationsFromDeals, identityTextFor };
