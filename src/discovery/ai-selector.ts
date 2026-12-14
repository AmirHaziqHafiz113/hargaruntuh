/**
 * DeepSeek picks ONE target from a compact, already-ranked candidate set. It can never widen the pool: the
 * answer is validated against the candidate ids, and anything else (unknown id, malformed JSON, wrong shape,
 * provider failure) is rejected so the planner falls back to the deterministic top candidate.
 *
 * One call per plan (≈ one a day), one prompt, no per-candidate calls. Usage is recorded by the shared
 * DeepSeek client in service_usage_events under operation "discovery_target_selection". The model's `reason`
 * is a one-line operator explanation — it is length-capped and stripped; no reasoning trace is requested or kept.
 */

import "server-only";

import { callDeepSeekChatJSON, type CallDeepSeekChatJSONInput, type DeepSeekChatResult } from "@/ai/deepseek/client";

import { AI_SELECTION } from "./config";
import type { AiStrategy, RankedTarget } from "./types";

export type AiSelectionFailure = "ai_call_failed" | "malformed_response" | "unknown_target" | "invalid_strategy";

export type AiSelectionResult =
  | { ok: true; targetId: string; reason: string; strategy: AiStrategy }
  | { ok: false; failure: AiSelectionFailure };

const STRATEGIES: readonly AiStrategy[] = ["performance", "exploration", "opportunity"];

const SYSTEM_PROMPT =
  "You choose which product search a Malaysian deal-discovery tool should run next. " +
  "Choose exactly ONE targetId from the provided candidates — never invent one. " +
  "Balance proven performance, exploring under-tested or long-unsearched targets, and category variety " +
  "(avoid repeating a category searched very recently unless it clearly performs best). " +
  'Reply with JSON only: {"targetId": string, "reason": string (one short sentence), "strategy": "performance"|"exploration"|"opportunity"}.';

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

export function buildCandidatePrompt(candidates: readonly RankedTarget[], recent: ReadonlyArray<{ keyword: string; category: string }>): string {
  return JSON.stringify({
    candidates: candidates.map((candidate) => ({
      targetId: candidate.target.id,
      keyword: candidate.target.keyword,
      category: candidate.target.category,
      score: round(candidate.score),
      components: {
        performance: round(candidate.components.performance),
        opportunity: round(candidate.components.opportunity),
        exploration: round(candidate.components.exploration),
        recencyPenalty: round(candidate.components.recencyPenalty),
        failurePenalty: round(candidate.components.failurePenalty),
        diversityPenalty: round(candidate.components.diversityPenalty),
      },
      history: {
        searches: candidate.stats.searches,
        activatedDeals: candidate.stats.activated,
        weakOrRejected: candidate.stats.weakOrRejected,
        insufficientMarketEvidence: candidate.stats.insufficientMarketEvidence,
        emptySearches: candidate.stats.emptySearches,
        clicks: candidate.stats.clicks,
        daysSinceLastSearch: candidate.stats.daysSinceLastSearch === null ? null : round(candidate.stats.daysSinceLastSearch),
      },
    })),
    recentSearches: recent.slice(0, AI_SELECTION.RECENT_TARGETS_SHOWN),
  });
}

function parseChoice(content: string, allowedIds: ReadonlySet<string>): AiSelectionResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, failure: "malformed_response" };
  }

  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: false, failure: "malformed_response" };
  }

  const record = parsed as Record<string, unknown>;

  if (typeof record.targetId !== "string" || typeof record.reason !== "string") {
    return { ok: false, failure: "malformed_response" };
  }

  if (!allowedIds.has(record.targetId)) {
    return { ok: false, failure: "unknown_target" };
  }

  if (typeof record.strategy !== "string" || !(STRATEGIES as readonly string[]).includes(record.strategy)) {
    return { ok: false, failure: "invalid_strategy" };
  }

  const reason = record.reason.replace(/\s+/g, " ").trim().slice(0, AI_SELECTION.MAX_REASON_LENGTH);

  if (reason.length === 0) {
    return { ok: false, failure: "malformed_response" };
  }

  return { ok: true, targetId: record.targetId, reason, strategy: record.strategy as AiStrategy };
}

export interface AiSelectorDeps {
  callModel?: (input: CallDeepSeekChatJSONInput) => Promise<DeepSeekChatResult>;
}

export async function selectTargetWithAi(
  candidates: readonly RankedTarget[],
  recent: ReadonlyArray<{ keyword: string; category: string }>,
  deps: AiSelectorDeps = {}
): Promise<AiSelectionResult> {
  if (candidates.length === 0) {
    return { ok: false, failure: "unknown_target" };
  }

  const callModel = deps.callModel ?? callDeepSeekChatJSON;

  let result: DeepSeekChatResult;

  try {
    result = await callModel({
      systemPrompt: SYSTEM_PROMPT,
      userPrompt: buildCandidatePrompt(candidates, recent),
      maxOutputTokens: AI_SELECTION.MAX_OUTPUT_TOKENS,
      timeoutMs: AI_SELECTION.TIMEOUT_MS,
      operation: AI_SELECTION.OPERATION,
    });
  } catch {
    return { ok: false, failure: "ai_call_failed" };
  }

  if (result.status !== "ok" || typeof result.content !== "string") {
    return { ok: false, failure: "ai_call_failed" };
  }

  return parseChoice(result.content, new Set(candidates.map((candidate) => candidate.target.id)));
}
