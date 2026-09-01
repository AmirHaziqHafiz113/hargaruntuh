/**
 * Web-crawl source readiness + the one crawl-budget constant Phase 3 needs
 * (task item 11's "conservative batch limit in one config location").
 *
 * Unlike src/ingestion/adapters/shopee-my/configuration.ts (env-var based,
 * one GLOBAL readiness check for the one Shopee MY source), a web-crawl
 * "source" is one row per onboarded retailer (Phase 1) — readiness is a
 * property of a SPECIFIC `data_sources` row's `configuration` column, not
 * of the process environment. This is exactly why `web-crawl` is not
 * registered in src/ingestion/registry.ts today: that registry's
 * `checkConfiguration: () => SourceConfigurationCheck` shape assumes one
 * global answer for one fixed slug, which cannot express "is THIS
 * retailer's row configured" for many dynamically-created retailer slugs.
 * See src/operations/retailers/preview-runner.ts for the actual per-source
 * loading this check is used from.
 */

import { parseWebCrawlConfiguration, WEB_CRAWL_SOURCE_TYPE, type WebCrawlSourceConfigurationV1 } from "@/operations/retailers/types";

/** Conservative ceiling on how many product pages a single "Preview Products" click fetches and extracts. Never raised by anything the admin submits — there is no limit input in the UI. */
export const MAX_PRODUCT_PREVIEW_LIMIT = 10;

/**
 * The ONE centralized TARGET size for one logical monitoring/collection run
 * (manual "Collect Products" or a scheduled occurrence) — Phase 4's own
 * "maxProductPagesPerMonitoringRun" (task item 3). This is the planned
 * TOTAL a chunked run works toward across possibly many scheduler ticks —
 * see MAX_WEBSITE_PAGES_PER_CHUNK below for how much of it one Worker
 * invocation actually attempts.
 */
export const MAX_PRODUCT_PAGES_PER_MONITORING_RUN = 50;

/**
 * Resumable chunked collection (production incident: a 50-page sequential
 * collection routinely exceeded Cloudflare's Cron Trigger wall-clock limit,
 * leaving `import_runs` stuck at `status = 'running'` forever once the
 * Worker invocation was killed mid-fetch — see
 * src/operations/scheduler/run-queued-manual-collections.ts's module doc
 * for the full mechanism this fixes).
 *
 * The ONE centralized ceiling on how many product pages ONE Worker
 * invocation (one 5-minute Cloudflare Cron Trigger tick) may fetch for a
 * single web-crawl import — never the full MAX_PRODUCT_PAGES_PER_MONITORING_RUN
 * batch in one call. At most `MAX_WEBSITE_PAGES_PER_CHUNK` external fetches,
 * each bounded by DEFAULT_DISCOVERY_LIMITS.requestTimeoutMs (8s) — a
 * conservative, comfortably-under-the-limit pathological-case ceiling of
 * roughly `5 * 8s = 40s` of sequential external wait, plus processing.
 *
 * A run that has not yet examined MAX_PRODUCT_PAGES_PER_MONITORING_RUN
 * pages (or run out of eligible pages first) is left `queued` — never
 * `running` — between chunks, so no Worker invocation ever owns it for
 * longer than one chunk's worth of work; see run-source.ts's chunked
 * collection flow.
 */
export const MAX_WEBSITE_PAGES_PER_CHUNK = 5;

/**
 * The hard ceiling collector.ts itself enforces on ANY run regardless of
 * what a caller requests — the actual safety backstop. Both
 * MAX_PRODUCT_PREVIEW_LIMIT and MAX_PRODUCT_PAGES_PER_MONITORING_RUN stay
 * comfortably under this; it only exists so a future caller can never
 * accidentally request an unbounded batch.
 */
export const MAX_PRODUCT_BATCH_CEILING = 100;

/**
 * A classification-hardening follow-up: `discovery/classify.ts`'s
 * `unknown` result is expected and common (see its own doc — a false
 * "product" guess is the harm this hardening removed, so `unknown` is now
 * the safe default for a lot more real pages). collector.ts fills any
 * REMAINING preview slots after strong `product`-typed candidates with a
 * SMALL number of `unknown` pages — never enough to turn "preview up to
 * 10 pages" into "fetch a meaningful fraction of the whole site". Strictly
 * smaller than MAX_PRODUCT_PREVIEW_LIMIT, and enforced independently of
 * how many slots are actually free.
 */
export const MAX_UNKNOWN_PREVIEW_CANDIDATES = 3;

export type WebCrawlSourceReadiness =
  | { ready: true; configuration: WebCrawlSourceConfigurationV1 }
  | { ready: false; reason: "not_web_crawl" | "invalid_configuration" };

/** Pure — no database, no network. Given a source's own `source_type`/`configuration` columns, decides whether it is a usable web-crawl source. */
export function checkWebCrawlSourceReadiness(sourceType: string, configuration: unknown): WebCrawlSourceReadiness {
  if (sourceType !== WEB_CRAWL_SOURCE_TYPE) {
    return { ready: false, reason: "not_web_crawl" };
  }

  const parsed = parseWebCrawlConfiguration(configuration);

  if (!parsed) {
    return { ready: false, reason: "invalid_configuration" };
  }

  return { ready: true, configuration: parsed };
}
