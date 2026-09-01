/**
 * Shared contracts for the AI Retailer Scout (Part D). Pure types only — no
 * database, no network. Mirrors src/watcher/types.ts's DealJudge shape: a
 * provider-neutral interface (`RetailerScout`) that a real DeepSeek
 * implementation (deepseek-scout.ts) satisfies, so a future non-DeepSeek
 * provider could be swapped in without touching the orchestration
 * (run-retailer-scout.ts) or any caller.
 */

import type { DiscoveryMethod, PageType } from "@/ingestion/adapters/web-crawl/discovery/types";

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

export type RetailerScoutOutcome =
  | { status: "ok"; verdicts: RetailerScoutCandidateVerdict[]; usage: RetailerScoutUsage }
  | { status: "not_configured" }
  | { status: "unavailable"; reason: string };

/**
 * The AI-provider interface (Part C) — implementations may be swapped
 * without callers (run-retailer-scout.ts) knowing which one is in use.
 * DeepSeek is the first (deepseek-scout.ts); nothing here is
 * DeepSeek-specific.
 */
export interface RetailerScout {
  scout(input: RetailerScoutInput): Promise<RetailerScoutOutcome>;
}
