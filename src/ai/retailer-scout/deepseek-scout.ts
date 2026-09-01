/**
 * DeepSeekRetailerScout — the first real RetailerScout implementation
 * (Part C/D/G). ONE batched DeepSeek call per Scout run, never one call per
 * candidate URL (Part I). Every rule from Part G is encoded in the system
 * prompt; the response is strictly validated before any of it is trusted —
 * an invented URL (one not present in the input candidate set) is dropped,
 * never registered (Part H).
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { getDeepSeekConfig } from "@/ai/deepseek/config";

import { DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS, DEEPSEEK_SCOUT_TIMEOUT_MS, MAX_SCOUT_REASON_LENGTH } from "./config";
import type { RetailerScout, RetailerScoutCandidateVerdict, RetailerScoutInput, RetailerScoutOutcome, RetailerScoutVerdictLabel } from "./types";

const SYSTEM_PROMPT = `You are Cheapskit's AI Retailer Scout. You are given a small, bounded list of candidate URLs discovered on one retailer's website, each with structural evidence (link/product counts, sample titles, sample discounts). Your ONLY job is to decide, for each candidate, whether it is a genuine page containing a collection of CURRENTLY PROMOTED products worth continuously watching for deal changes.

Rules, followed strictly:
- Evaluate ONLY the URLs supplied in the input. Never invent, guess, or modify a URL.
- You are given evidence, not raw HTML — never claim to have seen page content beyond what is supplied.
- Never make a price claim, never claim a specific discount is real, never create or describe a product.
- WATCH means: this looks like a real, currently-live collection of promoted/discounted products (a deal hub, clearance/sale grid, outlet page, etc).
- IGNORE means: informational/utility pages (terms, FAQ, guides, account pages), marketing/campaign landing pages with no actual product collection, or a generic catalogue/category page with no meaningful deal intent.
- When evidence is weak or ambiguous, prefer IGNORE with a low confidence rather than guessing WATCH.
- Keep each "reason" short (one sentence, plain text).

Respond with STRICT JSON ONLY, no prose, no markdown fences, in exactly this shape:
{"verdicts":[{"url":"<one of the supplied URLs, verbatim>","verdict":"WATCH"|"IGNORE","confidence":<integer 0-100>,"reason":"<short reason>"}]}
Include exactly one entry per supplied candidate URL, in any order.`;

function clampConfidence(value: unknown): number | null {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num)) {
    return null;
  }

  return Math.max(0, Math.min(100, Math.round(num)));
}

function truncateReason(value: string): string {
  return value.length > MAX_SCOUT_REASON_LENGTH ? `${value.slice(0, MAX_SCOUT_REASON_LENGTH - 1)}…` : value;
}

function isVerdictLabel(value: unknown): value is RetailerScoutVerdictLabel {
  return value === "WATCH" || value === "IGNORE";
}

/**
 * Parses and validates the model's JSON response. Only entries whose `url`
 * exactly matches a supplied candidate URL are trusted (Part H: "invented
 * URL rejected") — everything else is silently dropped, never surfaced as
 * an error (a partially-useful response is still useful).
 */
function parseVerdicts(content: string, knownUrls: Set<string>): RetailerScoutCandidateVerdict[] | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  const rawList = Array.isArray(parsed)
    ? parsed
    : parsed !== null && typeof parsed === "object" && Array.isArray((parsed as Record<string, unknown>).verdicts)
      ? (parsed as Record<string, unknown>).verdicts
      : null;

  if (!Array.isArray(rawList)) {
    return null;
  }

  const results: RetailerScoutCandidateVerdict[] = [];

  for (const entry of rawList) {
    if (entry === null || typeof entry !== "object") {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const url = record.url;

    if (typeof url !== "string" || !knownUrls.has(url)) {
      continue;
    }

    if (!isVerdictLabel(record.verdict)) {
      continue;
    }

    const confidence = clampConfidence(record.confidence);

    if (confidence === null) {
      continue;
    }

    const reason = typeof record.reason === "string" && record.reason.trim().length > 0 ? truncateReason(record.reason.trim()) : "No reason given.";

    results.push({ url, verdict: record.verdict, confidence, reason });
  }

  return results;
}

export function createDeepSeekRetailerScout(): RetailerScout {
  return {
    async scout(input: RetailerScoutInput): Promise<RetailerScoutOutcome> {
      const config = getDeepSeekConfig();

      if (!config) {
        return { status: "not_configured" };
      }

      if (input.candidates.length === 0) {
        return { status: "ok", verdicts: [], usage: { aiProvider: "deepseek", aiModel: config.model, aiCalls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 } };
      }

      const userPrompt = JSON.stringify(input);

      const result = await callDeepSeekChatJSON({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        maxOutputTokens: DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS,
        timeoutMs: DEEPSEEK_SCOUT_TIMEOUT_MS,
      });

      if (result.status === "not_configured") {
        return { status: "not_configured" };
      }

      if (result.status !== "ok" || !result.content) {
        return { status: "unavailable", reason: result.status };
      }

      const knownUrls = new Set(input.candidates.map((candidate) => candidate.url));
      const verdicts = parseVerdicts(result.content, knownUrls);

      if (verdicts === null) {
        return { status: "unavailable", reason: "invalid_response" };
      }

      return {
        status: "ok",
        verdicts,
        usage: {
          aiProvider: "deepseek",
          aiModel: config.model,
          aiCalls: 1,
          inputTokens: result.usage?.inputTokens ?? 0,
          outputTokens: result.usage?.outputTokens ?? 0,
          latencyMs: result.latencyMs,
        },
      };
    },
  };
}
