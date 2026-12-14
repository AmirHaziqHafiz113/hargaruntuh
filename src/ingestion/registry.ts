/**
 * Approved source registry.
 *
 * `data_sources` (the database table) merely DESCRIBES a source. This
 * registry is the one place that decides whether Cheapskit actually knows
 * how to EXECUTE it — an arbitrary `data_sources` row is never runnable
 * just because it exists, and a source identifier arriving from a browser
 * request never resolves to code by dynamic import, `eval`, or a factory
 * looked up by an arbitrary string. Adding a new runnable source means
 * adding an entry here, deliberately, in code review.
 *
 * Pure lookup logic — no database, no React. Constructing an adapter
 * (`createAdapter()`) does touch server-only ingestion code, so this module
 * itself is server-only, but `getSourceRunnability`'s environment check is
 * plain `process.env` reasoning and is exercised directly in tests.
 */

import "server-only";

import { createLocalFixtureAdapter, LOCAL_FIXTURE_SOURCE_SLUG } from "./adapters/local-fixture-adapter";
import {
  checkShopeeMyConfiguration,
  createShopeeMyAdapterFromEnv,
  SHOPEE_MY_SOURCE_SLUG,
} from "./adapters/shopee-my";
import type { IngestionAdapter } from "./types";

/**
 * Whether a registered source currently has enough configuration to run —
 * distinct from `developmentOnly`/`schedulingAllowed`, which are fixed,
 * code-reviewed facts about a source. This is checked live, so a source can
 * go from unconfigured to configured (or back) without a code change — e.g.
 * Shopee MY, which stays safely unrunnable until its provider is chosen and
 * SHOPEE_MY_PROVIDER is set (src/ingestion/adapters/shopee-my/configuration.ts).
 * `missing` is a list of NAMES only (env vars, config keys) — never a value,
 * and never a credential.
 */
export type SourceConfigurationCheck = { configured: true } | { configured: false; missing: string[] };

export interface RegisteredSource {
  /** Must exactly match a `data_sources.slug` row — this is the join key between the database and this registry. */
  slug: string;
  createAdapter: () => IngestionAdapter;
  /**
   * True when this adapter must never run outside development — e.g. the
   * fixture adapter, which writes synthetic data over real listings/price
   * history and must never be reachable from a production admin panel.
   * Enforced by `getSourceRunnability` below, not merely by hiding a button
   * in the UI.
   */
  developmentOnly: boolean;
  /**
   * Whether runRegisteredSource runs the generic whole-catalog evaluateDeals()
   * sweep after a successful import. Default true. false for a source whose
   * marketplace is excluded from that sweep anyway (shopee: deals come only
   * from the Shopee-specific verification, see src/deals/source-policy.ts) —
   * the import cannot change any listing the sweep would manage, so running
   * it would only spend requests re-evaluating unrelated marketplaces.
   */
  dealEvaluationAllowed?: boolean;
  /**
   * Whether this source may EVER be picked up by the scheduled-import
   * system (supabase/migrations/0010_source_scheduling.sql,
   * src/operations/scheduler/), independent of whether it may be run
   * manually via "Run Now". Being runnable does not imply being safe to
   * schedule — 'local-fixture' is deliberately `false` below: fine to
   * trigger by hand in development for testing, but writing synthetic data
   * on a recurring, unattended cadence is never desired. A future real
   * marketplace adapter opts into scheduling explicitly, in code review,
   * the same deliberate way `developmentOnly` already gates manual
   * runnability. Enforced by `getSourceSchedulingCapability` below, not
   * merely by hiding an "Enable Schedule" button in the UI.
   */
  schedulingAllowed: boolean;
  /**
   * Optional live readiness check, for a source that needs external
   * credentials/provider configuration before it can safely run at all
   * (e.g. 'shopee-my' below). Omitted entirely for sources — like
   * 'local-fixture' — that need no configuration. When present and it
   * reports `configured: false`, `getSourceRunnability` refuses the source
   * with reason "not_configured", which flows through to
   * `getSourceSchedulingCapability` too: an unconfigured source is never
   * schedulable, regardless of `schedulingAllowed`.
   */
  checkConfiguration?: () => SourceConfigurationCheck;
}

const REGISTRY: ReadonlyMap<string, RegisteredSource> = new Map<string, RegisteredSource>([
  [
    LOCAL_FIXTURE_SOURCE_SLUG,
    {
      slug: LOCAL_FIXTURE_SOURCE_SLUG,
      // Always the adapter's normal/default scenario. The registry never
      // exposes a scenario selector — that stays a development-testing
      // concern of /api/dev/fixture-ingestion, not something a
      // production-shaped admin action can be steered into.
      createAdapter: () => createLocalFixtureAdapter(),
      developmentOnly: true,
      // Deliberate: see the schedulingAllowed doc above. This is a manual
      // testing tool, never a recurring unattended job.
      schedulingAllowed: false,
    },
  ],
  [
    SHOPEE_MY_SOURCE_SLUG,
    {
      slug: SHOPEE_MY_SOURCE_SLUG,
      // Builds the Apify-backed adapter, and throws unless SHOPEE_MY_PROVIDER=apify and its credentials
      // are set — see its doc in adapter.ts. checkConfiguration below refuses this source before
      // createAdapter() is ever reached (checkSourcePreconditions, src/operations/imports/preconditions.ts).
      createAdapter: createShopeeMyAdapterFromEnv,
      // Real production data, not a development tool — same shape as any
      // future real marketplace adapter, gated by checkConfiguration
      // instead.
      developmentOnly: false,
      // Deliberate opt-in, same as the schedulingAllowed doc above requires
      // — a real marketplace source is expected to run on the recurring
      // Cloudflare Cron scheduler once configured. checkConfiguration is
      // what actually keeps it inert until then.
      schedulingAllowed: true,
      // Shopee is excluded from the generic evaluateDeals() sweep (source-policy.ts); its deals
      // come only from verifyApifyShopeeCandidates (afterIngestion), so skip the pointless sweep.
      dealEvaluationAllowed: false,
      checkConfiguration: checkShopeeMyConfiguration,
    },
  ],
]);

export function getRegisteredSource(slug: string): RegisteredSource | null {
  return REGISTRY.get(slug) ?? null;
}

export type SourceRunnability =
  | { runnable: true }
  | { runnable: false; reason: "not_registered" | "development_only" | "not_configured" };

/**
 * Whether `slug` may execute in the CURRENT process right now.
 * `NODE_ENV !== "production"` is treated as development/runnable for a
 * `developmentOnly` entry — the same convention every `/api/dev/*` route in
 * this project already uses to gate itself. A registered entry with a
 * `checkConfiguration` that currently reports `configured: false` is
 * refused with reason "not_configured", checked after the environment gate
 * so a development-only source blocked in production still reports the more
 * specific "development_only" reason first.
 */
export function getSourceRunnability(slug: string): SourceRunnability {
  const entry = getRegisteredSource(slug);

  if (!entry) {
    return { runnable: false, reason: "not_registered" };
  }

  if (entry.developmentOnly && process.env.NODE_ENV === "production") {
    return { runnable: false, reason: "development_only" };
  }

  if (entry.checkConfiguration && !entry.checkConfiguration().configured) {
    return { runnable: false, reason: "not_configured" };
  }

  return { runnable: true };
}

export type SourceSchedulingCapabilityReason =
  | "not_registered"
  | "development_only"
  | "not_configured"
  | "scheduling_not_allowed";

export type SourceSchedulingCapability =
  | { schedulable: true }
  | { schedulable: false; reason: SourceSchedulingCapabilityReason };

/**
 * Whether `slug` may be picked up by the scheduled-import system in the
 * CURRENT process — a strictly narrower question than
 * `getSourceRunnability`'s "may this run right now via Run Now/Retry".
 * Reuses `getSourceRunnability` for the registration + environment checks
 * so the two can never drift apart, then additionally requires the
 * registry's own explicit `schedulingAllowed` opt-in. A source that is
 * runnable but not `schedulingAllowed` (e.g. 'local-fixture') is correctly
 * reported as not schedulable here even though `getSourceRunnability` would
 * say it's runnable.
 */
export function getSourceSchedulingCapability(slug: string): SourceSchedulingCapability {
  const runnability = getSourceRunnability(slug);

  if (!runnability.runnable) {
    return { schedulable: false, reason: runnability.reason };
  }

  const entry = getRegisteredSource(slug);

  if (!entry) {
    // Unreachable given getSourceRunnability already confirmed
    // registration — kept for type-safety and defensive clarity only.
    return { schedulable: false, reason: "not_registered" };
  }

  if (!entry.schedulingAllowed) {
    return { schedulable: false, reason: "scheduling_not_allowed" };
  }

  return { schedulable: true };
}
