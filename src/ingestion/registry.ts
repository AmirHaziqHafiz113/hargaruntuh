/**
 * Approved source registry.
 *
 * `data_sources` (the database table) merely DESCRIBES a source. This
 * registry is the one place that decides whether HargaRuntuh actually knows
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
import type { IngestionAdapter } from "./types";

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
    },
  ],
]);

export function getRegisteredSource(slug: string): RegisteredSource | null {
  return REGISTRY.get(slug) ?? null;
}

export type SourceRunnability =
  | { runnable: true }
  | { runnable: false; reason: "not_registered" | "development_only" };

/**
 * Whether `slug` may execute in the CURRENT process right now.
 * `NODE_ENV !== "production"` is treated as development/runnable for a
 * `developmentOnly` entry — the same convention every `/api/dev/*` route in
 * this project already uses to gate itself.
 */
export function getSourceRunnability(slug: string): SourceRunnability {
  const entry = getRegisteredSource(slug);

  if (!entry) {
    return { runnable: false, reason: "not_registered" };
  }

  if (entry.developmentOnly && process.env.NODE_ENV === "production") {
    return { runnable: false, reason: "development_only" };
  }

  return { runnable: true };
}
