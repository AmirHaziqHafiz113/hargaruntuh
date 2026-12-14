/**
 * A SMALL, bounded, sanitized summary of one Market Intelligence refresh — persisted on the product's existing
 * `market_intelligence_state` row (inside `last_result`, written by the same upsert that already records the attempt),
 * so a run can be inspected afterwards without sitting in `wrangler tail`. One summary per product (newest wins):
 * auditability, not a log warehouse. Nothing here ever holds a URL, response body, header, cookie, key or provider text:
 * only counts, fixed-vocabulary words, the query key and a short product label.
 */

import type { DiscoverySink, LogCandidateOutcomeInput, LogMarketDiscoverySummaryInput } from "@/shopee/market/retail-discovery/diagnostics";

export const RUN_DIAGNOSTICS_VERSION = 1;
const MAX_STORED_CHARS = 1500;
const MAX_REJECTION_KEYS = 16;

/** Fixed vocabulary of rejection causes (anything else collapses to "other"). */
const SAFE_CAUSES = new Set([
  "model_code_missing",
  "brand_missing",
  "variant_conflict",
  "size_conflict",
  "fetch_http_401",
  "fetch_http_403",
  "fetch_http_404",
  "fetch_http_429",
  "fetch_http_4xx",
  "fetch_http_5xx",
  "fetch_http_other",
  "fetch_timeout",
  "fetch_redirect_rejected",
  "fetch_network_error",
  "fetch_request_headroom",
  "fetch_budget_exhausted",
  "fetch_unsupported_response",
  "fetch_url_rejected",
  "fetch_parse_failure",
  "no_price",
  "not_product_page",
  "non_myr",
  "not_available",
  "url_filtered",
  "extraction_failed",
  "identity_low",
  "ai_different_product",
  "ai_uncertain",
  "ai_unavailable",
  "unknown_retailer_verification_failed",
  "generic_hosted_store",
  "other",
]);

export type QueryStrategy = "exact_model_code" | "generic_phrase";

export interface RunDiagnostics {
  v: typeof RUN_DIAGNOSTICS_VERSION;
  ranAt: string;
  /** Job outcome word (observations_written, no_usable_evidence, provider_failure, ...). */
  outcome: string;
  /** Short product label (no URLs). */
  product: string;
  modelCode: string | null;
  queryKey: string | null;
  strategy: QueryStrategy;
  /** Tavily queries that actually ran (0-2). */
  queries: number;
  candidatesReturned: number;
  candidatesChecked: number;
  accepted: number;
  rejected: number;
  observationsWritten: number;
  rejections: Record<string, number>;
  /** Requests this refresh spent before its own bookkeeping write; null when unmetered. */
  requests: number | null;
  /** Whole-invocation request count so far, and whether it was within the hard envelope; null when unmetered. */
  invocationRequests: number | null;
  withinHardLimit: boolean | null;
  /** Deal intelligence snapshots refreshed from this run's observations (inline bridge); absent on older summaries. */
  snapshotsUpdated?: number;
}

/** The single safe cause word for one rejected candidate. */
export function causeOf(input: Pick<LogCandidateOutcomeInput, "reason" | "detail">): string {
  const reason = (input.reason ?? "OTHER_SAFE_REASON").toLowerCase();
  const raw = reason === "fetch_failed" || reason === "identity_low" ? (input.detail ?? reason) : reason;

  return SAFE_CAUSES.has(raw) ? raw : "other";
}

export interface RunCollector {
  sink: DiscoverySink;
  snapshot(): Pick<RunDiagnostics, "queries" | "candidatesReturned" | "candidatesChecked" | "accepted" | "rejected" | "rejections">;
}

/** Collects counts from the existing per-candidate / per-query diagnostics for ONE acquisition. Pure in-memory. */
export function createRunCollector(): RunCollector {
  let queries = 0;
  let returned = 0;
  let checked = 0;
  let accepted = 0;
  let rejected = 0;
  const rejections: Record<string, number> = {};

  return {
    sink: {
      candidate(input: LogCandidateOutcomeInput) {
        checked += 1;

        if (input.outcome === "accepted") {
          accepted += 1;

          return;
        }

        rejected += 1;
        const cause = causeOf(input);

        rejections[cause] = (rejections[cause] ?? 0) + 1;
      },
      summary(input: LogMarketDiscoverySummaryInput) {
        if (input.provider === "tavily") {
          queries += 1;
          returned += Math.max(0, input.resultCount);
        }
      },
    },
    snapshot: () => ({ queries, candidatesReturned: returned, candidatesChecked: checked, accepted, rejected, rejections: { ...rejections } }),
  };
}

function safeLabel(text: string): string {
  return text.replace(/https?:\/\/\S+/gi, "").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function buildRunDiagnostics(input: {
  ranAt: Date;
  outcome: string;
  productName: string;
  modelCode: string | null;
  queryKey: string | null;
  collected: ReturnType<RunCollector["snapshot"]> | null;
  observationsWritten: number;
  requests: number | null;
  invocationRequests: number | null;
  hardLimit: number;
  snapshotsUpdated?: number;
}): RunDiagnostics {
  const collected = input.collected ?? { queries: 0, candidatesReturned: 0, candidatesChecked: 0, accepted: 0, rejected: 0, rejections: {} };
  const entries = Object.entries(collected.rejections).sort((a, b) => b[1] - a[1]).slice(0, MAX_REJECTION_KEYS);

  return {
    v: RUN_DIAGNOSTICS_VERSION,
    ranAt: input.ranAt.toISOString(),
    outcome: input.outcome,
    product: safeLabel(input.productName),
    modelCode: input.modelCode ? input.modelCode.slice(0, 24) : null,
    queryKey: input.queryKey ? input.queryKey.slice(0, 160) : null,
    strategy: input.modelCode ? "exact_model_code" : "generic_phrase",
    queries: collected.queries,
    candidatesReturned: collected.candidatesReturned,
    candidatesChecked: collected.candidatesChecked,
    accepted: collected.accepted,
    rejected: collected.rejected,
    observationsWritten: Math.max(0, input.observationsWritten),
    rejections: Object.fromEntries(entries),
    requests: input.requests,
    invocationRequests: input.invocationRequests,
    withinHardLimit: input.invocationRequests === null ? null : input.invocationRequests <= input.hardLimit,
    ...(input.snapshotsUpdated !== undefined ? { snapshotsUpdated: input.snapshotsUpdated } : {}),
  };
}

/** The string stored in `last_result`. Bounded: if it would exceed the cap, the rejection map is dropped first. */
export function encodeRunDiagnostics(diagnostics: RunDiagnostics): string {
  let text = JSON.stringify(diagnostics);

  if (text.length > MAX_STORED_CHARS) {
    text = JSON.stringify({ ...diagnostics, rejections: {}, product: diagnostics.product.slice(0, 30) });
  }

  return text.slice(0, MAX_STORED_CHARS);
}

/** Reads `last_result` back. A plain legacy label (or garbage) yields null — never a guess. */
export function parseRunDiagnostics(text: string | null): RunDiagnostics | null {
  if (!text || !text.startsWith("{")) return null;

  try {
    const value = JSON.parse(text) as Partial<RunDiagnostics>;

    if (value.v !== RUN_DIAGNOSTICS_VERSION || typeof value.ranAt !== "string" || typeof value.outcome !== "string") return null;

    const num = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? n : 0);
    const rejections: Record<string, number> = {};

    for (const [key, count] of Object.entries(value.rejections ?? {})) {
      if (SAFE_CAUSES.has(key) && typeof count === "number") rejections[key] = count;
    }

    return {
      v: 1,
      ranAt: value.ranAt,
      outcome: value.outcome,
      product: typeof value.product === "string" ? value.product : "",
      modelCode: typeof value.modelCode === "string" ? value.modelCode : null,
      queryKey: typeof value.queryKey === "string" ? value.queryKey : null,
      strategy: value.strategy === "exact_model_code" ? "exact_model_code" : "generic_phrase",
      queries: num(value.queries),
      candidatesReturned: num(value.candidatesReturned),
      candidatesChecked: num(value.candidatesChecked),
      accepted: num(value.accepted),
      rejected: num(value.rejected),
      observationsWritten: num(value.observationsWritten),
      rejections,
      requests: typeof value.requests === "number" ? value.requests : null,
      invocationRequests: typeof value.invocationRequests === "number" ? value.invocationRequests : null,
      withinHardLimit: typeof value.withinHardLimit === "boolean" ? value.withinHardLimit : null,
      ...(typeof value.snapshotsUpdated === "number" ? { snapshotsUpdated: value.snapshotsUpdated } : {}),
    };
  } catch {
    return null;
  }
}
