/**
 * Shared contracts for the AI Retailer Scout (Part D). Pure types only — no
 * database, no network. Mirrors src/watcher/types.ts's DealJudge shape: a
 * provider-neutral interface (`RetailerScout`) that a real DeepSeek
 * implementation (deepseek-scout.ts) satisfies, so a future non-DeepSeek
 * provider could be swapped in without touching the orchestration
 * (run-retailer-scout.ts) or any caller.
 */

import type { DiscoveryMethod, PageType } from "@/ingestion/adapters/web-crawl/discovery/types";
import type { DeepSeekFailureReason } from "@/ai/deepseek/client";

export const RETAILER_SCOUT_VERDICTS = ["WATCH", "IGNORE"] as const;
export type RetailerScoutVerdictLabel = (typeof RETAILER_SCOUT_VERDICTS)[number];

/**
 * Compact, bounded evidence for ONE candidate page (Part E) — never raw
 * HTML, never an entire page body. Every array/string field here is
 * length-capped by config.ts's own limits before this shape is built.
 */
export interface RetailerScoutCandidateEvidence {
  url: string;
  pathname: string;
  /** From the fetched page's <title> tag, length-capped. Null if unavailable. */
  pageTitle: string | null;
  existingPageType: PageType;
  productLinkCount: number;
  structuredProductCount: number;
  /** signals.length from extractDealPageProductSignals — total distinct product cards found (structured + bare-link), independent of whether each carries a title/discount. */
  productSignalCount: number;
  sampleProductTitles: string[];
  discountBadgeCount: number;
  sampleDiscounts: number[];
  /**
   * Anchor text used to discover this page. Honestly null today — the
   * discovery pipeline (discovered_pages) never stores the real anchor
   * text a link was found under, only discoveredFrom (the parent page's
   * URL). Populating this for real would need a schema change, and no
   * migration is being added for it in this task (see AGENTS.md: "prefer
   * no migration"). Kept in the evidence shape to match Part E's spec and
   * to make the gap visible/greppable rather than silently omitting the
   * field.
   */
  anchorText: string | null;
  discoveryMethod: DiscoveryMethod;
}

export interface RetailerScoutInput {
  retailer: { hostname: string };
  candidates: RetailerScoutCandidateEvidence[];
}

export interface RetailerScoutCandidateVerdict {
  url: string;
  verdict: RetailerScoutVerdictLabel;
  /** 0-100 integer. */
  confidence: number;
  /** Short, human-readable, safe to log/display — never raw HTML or a stack trace. */
  reason: string;
}

export interface RetailerScoutUsage {
  aiProvider: string;
  aiModel: string;
  aiCalls: number;
  inputTokens: number;
  outputTokens: number;
  latencyMs: number;
}

/**
 * The client's own envelope/HTTP-level reasons (missing_choices,
 * missing_message, empty_content, invalid_json, http_401, http_429,
 * http_5xx, timeout), extended with two CONTENT-level reasons only
 * Retailer Scout can diagnose (it's the layer that knows the expected
 * `{"results":[...]}` schema and the set of known candidate URLs):
 *   - schema_invalid: content parsed as JSON but wasn't the expected shape
 *     (no top-level "results" array).
 *   - invented_url: every entry in an otherwise well-shaped response named
 *     a URL that was never supplied as a candidate (a total-response
 *     failure mode, distinct from the normal per-entry silent-drop — see
 *     deepseek-scout.ts's own doc for that ordinary case).
 */
export type RetailerScoutFailureReason = DeepSeekFailureReason | "schema_invalid" | "invented_url";

export type RetailerScoutOutcome =
  | { status: "ok"; verdicts: RetailerScoutCandidateVerdict[]; usage: RetailerScoutUsage }
  | { status: "not_configured" }
  | { status: "unavailable"; reason: RetailerScoutFailureReason };

/**
 * The AI-provider interface (Part C) — implementations may be swapped
 * without callers (run-retailer-scout.ts) knowing which one is in use.
 * DeepSeek is the first (deepseek-scout.ts); nothing here is
 * DeepSeek-specific.
 */
export interface RetailerScout {
  scout(input: RetailerScoutInput): Promise<RetailerScoutOutcome>;
}
