/**
 * DeepSeekRetailerScout — the first real RetailerScout implementation
 * (Part C/D/G). ONE batched DeepSeek call per Scout run, never one call per
 * candidate URL (Part I). Every rule from Part G is encoded in the system
 * prompt; the response is strictly validated before any of it is trusted —
 * an invented URL (one not present in the input candidate set) is dropped,
 * never registered (Part H).
 *
 * Response schema is ONE flat top-level key, "results" — the single schema
 * the system prompt asks for and this file parses, never a
 * "verdicts"-or-bare-array fallback (a prior version accepted either shape,
 * which only made a real mismatch harder to diagnose — see
 * src/ai/deepseek/client.ts's own incident doc for the related
 * invalid_response root cause).
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { getDeepSeekConfig } from "@/ai/deepseek/config";

import { DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS, DEEPSEEK_SCOUT_TIMEOUT_MS, MAX_SCOUT_REASON_LENGTH } from "./config";
import type {
  RetailerScout,
  RetailerScoutCandidateVerdict,
  RetailerScoutInput,
  RetailerScoutOutcome,
  RetailerScoutVerdictLabel,
} from "./types";

const SYSTEM_PROMPT = `You are Cheapskit's AI Retailer Scout. You are given a small, bounded list of candidate URLs discovered on one retailer's website, each with structural evidence (link/product counts, sample titles, sample discounts). Your ONLY job is to decide, for each candidate, whether it is a genuine page containing a collection of CURRENTLY PROMOTED products worth continuously watching for deal changes.

Rules, followed strictly:
- Evaluate ONLY the URLs supplied in the input. Never invent, guess, or modify a URL.
- You are given evidence, not raw HTML — never claim to have seen page content beyond what is supplied.
- Never make a price claim, never claim a specific discount is real, never create or describe a product.
- WATCH means: this looks like a real, currently-live collection of promoted/discounted products (a deal hub, clearance/sale grid, outlet page, etc).
- IGNORE means: informational/utility pages (terms, FAQ, guides, account pages), marketing/campaign landing pages with no actual product collection, or a generic catalogue/category page with no meaningful deal intent.
- When evidence is weak or ambiguous, prefer IGNORE with a low confidence rather than guessing WATCH.
- Keep each "reason" short (one sentence, plain text).

Return JSON only. No prose, no markdown fences, no explanation outside the JSON object. Respond in EXACTLY this shape, with exactly one top-level key, "results":
{"results":[{"url":"<one of the supplied URLs, verbatim>","verdict":"WATCH"|"IGNORE","confidence":<integer 0-100>,"reason":"<short reason>"}]}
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

type ParseScoutContentResult =
  | { ok: true; verdicts: RetailerScoutCandidateVerdict[]; droppedInvalidEntries: number; droppedInventedUrls: number }
  | { ok: false; reason: "invalid_json" | "schema_invalid" | "invented_url" };

/**
 * Parses and validates the model's JSON content (already extracted from
 * `choices[0].message.content` by the client — never the HTTP envelope
 * itself, see this module's own doc). Only entries whose `url` exactly
 * matches a supplied candidate URL are trusted (Part H: "invented URL
 * rejected"); a malformed/invented individual entry is silently dropped
 * from an otherwise-usable response (a partially-useful response is still
 * useful) — the harder `invented_url` FAILURE only fires when the response
 * had entries but NONE of them survived validation, which means the model
 * ignored the candidate set entirely rather than making one bad call.
 */
function parseScoutContent(content: string, knownUrls: Set<string>): ParseScoutContentResult {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return { ok: false, reason: "invalid_json" };
  }

  if (parsed === null || typeof parsed !== "object" || !Array.isArray((parsed as Record<string, unknown>).results)) {
    return { ok: false, reason: "schema_invalid" };
  }

  const rawList = (parsed as Record<string, unknown>).results as unknown[];
  const verdicts: RetailerScoutCandidateVerdict[] = [];
  let droppedInvalidEntries = 0;
  let droppedInventedUrls = 0;

  for (const entry of rawList) {
    if (entry === null || typeof entry !== "object") {
      droppedInvalidEntries += 1;
      continue;
    }

    const record = entry as Record<string, unknown>;
    const url = record.url;

    if (typeof url !== "string") {
      droppedInvalidEntries += 1;
      continue;
    }

    if (!knownUrls.has(url)) {
      droppedInventedUrls += 1;
      continue;
    }

    if (!isVerdictLabel(record.verdict)) {
      droppedInvalidEntries += 1;
      continue;
    }

    const confidence = clampConfidence(record.confidence);

    if (confidence === null) {
      droppedInvalidEntries += 1;
      continue;
    }

    const reason = typeof record.reason === "string" && record.reason.trim().length > 0 ? truncateReason(record.reason.trim()) : "No reason given.";

    verdicts.push({ url, verdict: record.verdict, confidence, reason });
  }

  // Every entry present but none survived, AND at least one was an invented
  // URL — the model answered about the wrong URLs entirely, not just one
  // bad entry among good ones. Surfaced as a distinct failure so it's
  // diagnosable from a log line rather than silently returning an empty
  // verdict list indistinguishable from "zero candidates were watchable".
  if (rawList.length > 0 && verdicts.length === 0 && droppedInventedUrls > 0) {
    return { ok: false, reason: "invented_url" };
  }

  return { ok: true, verdicts, droppedInvalidEntries, droppedInventedUrls };
}

export function createDeepSeekRetailerScout(): RetailerScout {
  return {
    async scout(input: RetailerScoutInput): Promise<RetailerScoutOutcome> {
      const config = getDeepSeekConfig();

      if (!config) {
        return { status: "not_configured" };
      }

      if (input.candidates.length === 0) {
        return {
          status: "ok",
          verdicts: [],
          usage: { aiProvider: "deepseek", aiModel: config.model, aiCalls: 0, inputTokens: 0, outputTokens: 0, latencyMs: 0 },
        };
      }

      const userPrompt = JSON.stringify(input);

      const result = await callDeepSeekChatJSON({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        maxOutputTokens: DEEPSEEK_SCOUT_MAX_OUTPUT_TOKENS,
        timeoutMs: DEEPSEEK_SCOUT_TIMEOUT_MS,
        thinking: { type: "disabled" },
        operation: "retailer_scout",
      });

      if (result.status === "not_configured") {
        return { status: "not_configured" };
      }

      if (result.status !== "ok" || !result.content) {
        return { status: "unavailable", reason: result.reason ?? "invalid_json" };
      }

      const knownUrls = new Set(input.candidates.map((candidate) => candidate.url));
      const parsedContent = parseScoutContent(result.content, knownUrls);

      if (!parsedContent.ok) {
        return { status: "unavailable", reason: parsedContent.reason };
      }

      if (parsedContent.droppedInvalidEntries > 0 || parsedContent.droppedInventedUrls > 0) {
        // Safe to log: counts only, never the raw content/URLs themselves.
        console.log("[deepseek-scout] dropped entries", {
          droppedInvalidEntries: parsedContent.droppedInvalidEntries,
          droppedInventedUrls: parsedContent.droppedInventedUrls,
        });
      }

      return {
        status: "ok",
        verdicts: parsedContent.verdicts,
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
