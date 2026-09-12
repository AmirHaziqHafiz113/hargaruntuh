/**
 * Daily Social Deal Desk — DeepSeek platform-copy generation (task sections
 * 15-19). "DeepSeek handles language only. CODE OWNS FACTS."
 *
 * - This module NEVER asks DeepSeek to compute a price, saving, discount,
 *   or URL — every number is supplied, already computed, in the prompt.
 * - Every generated caption is fact-checked against the SAME supplied
 *   numbers before being trusted (validateGeneratedCaptions) — a caption
 *   containing an unsupported number is rejected outright, never shown to
 *   staff.
 * - On ANY failure (DeepSeek unavailable, invalid JSON, failed validation),
 *   falls back to the EXISTING deterministic generator
 *   (src/social/caption.ts's generateCaption) — DeepSeek is an
 *   enhancement, never a dependency; the Posting Kit always has usable copy.
 * - Cached by a fingerprint of the facts (buildDeskCaptionFingerprint) —
 *   src/lib/admin/social-desk/today-queries.ts / posting-kit-actions.ts own
 *   the actual "is the cached fingerprint still current" check and never
 *   call this module again when it is.
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { formatPrice } from "@/lib/format";

import { generateCaption, type CaptionFacts } from "./caption";
import type { SocialPlatform } from "./types";

export interface DeskCaptionFacts {
  productName: string;
  currentPrice: number;
  previousPrice: number | null;
  saving: number | null;
  discountPercent: number | null;
  source: string;
  category: string | null;
  dealReason: string | null;
  dealScore: number;
  destinationUrl: string;
}

const DESK_PLATFORMS: readonly SocialPlatform[] = ["threads", "x", "tiktok"];

/**
 * A stable fingerprint of the FACTUAL inputs that would change the
 * generated copy — task section 17's "if fingerprint unchanged, reuse
 * saved generated copy, DeepSeek calls = 0." Numbers are rounded to the
 * cent/whole-percent so display-only floating point noise never produces a
 * spurious cache miss.
 */
export function buildDeskCaptionFingerprint(facts: DeskCaptionFacts, eventType: string): string {
  const round = (value: number | null) => (value === null ? "null" : Math.round(value * 100));

  return [
    facts.productName,
    round(facts.currentPrice),
    round(facts.previousPrice),
    round(facts.saving),
    facts.discountPercent === null ? "null" : Math.round(facts.discountPercent),
    facts.source,
    eventType,
  ].join("|");
}

function toCaptionFacts(facts: DeskCaptionFacts): CaptionFacts {
  return {
    productTitle: facts.productName,
    currentPrice: facts.currentPrice,
    referencePrice: facts.previousPrice,
    discountPercent: facts.discountPercent,
    savingsAmount: facts.saving,
    marketplaceName: facts.source,
    destinationUrl: facts.destinationUrl,
  };
}

/** The deterministic fallback for every platform — reuses the EXISTING, already-tested generator verbatim (task section 18's own example is exactly this generator's own shape). */
export function buildFallbackCaptions(facts: DeskCaptionFacts): Record<SocialPlatform, string> {
  const captionFacts = toCaptionFacts(facts);

  return {
    threads: generateCaption(captionFacts, "threads"),
    x: generateCaption(captionFacts, "x"),
    tiktok: generateCaption(captionFacts, "tiktok"),
    facebook: generateCaption(captionFacts, "facebook"),
    instagram: generateCaption(captionFacts, "instagram"),
    telegram: generateCaption(captionFacts, "telegram"),
  };
}

/**
 * Every number allowed to appear in a generated caption, as strings a
 * generous regex could plausibly match (with and without thousands
 * separators/decimals) — task section 19: "verify that any factual
 * price/discount numbers appearing in the AI output match the supplied
 * facts." A caption is REJECTED (falls back) if it contains a
 * price-shaped number not in this allowed set.
 */
function buildAllowedNumbers(facts: DeskCaptionFacts): Set<string> {
  const allowed = new Set<string>();

  const addNumber = (value: number | null) => {
    if (value === null) return;

    const rounded = Math.round(value);
    const withCents = value.toFixed(2);

    allowed.add(String(rounded));
    allowed.add(withCents);
    allowed.add(rounded.toLocaleString("en-US"));
  };

  addNumber(facts.currentPrice);
  addNumber(facts.previousPrice);
  addNumber(facts.saving);
  addNumber(facts.discountPercent);
  addNumber(facts.dealScore);

  return allowed;
}

/** Matches a price/percent-shaped number: digits with optional thousands separators and up to 2 decimal places. Deliberately does NOT match a bare 1-2 digit integer (e.g. hashtag counts, "3/5 progress") — those are never factual price/discount claims. */
const PRICE_SHAPED_NUMBER_PATTERN = /\b\d{1,3}(?:,\d{3})*(?:\.\d{1,2})?\b/g;

/**
 * `\b` treats a currency prefix glued directly to a number (e.g. "RM1,699")
 * as having NO boundary before the digits — both "M" and "1" are word
 * characters — which would otherwise make the regex below latch onto only
 * the LAST comma-group of a thousands-separated number (misreading
 * "RM1,699" as the bare number "699") or miss a prefixed number with no
 * separator entirely (misreading "RM999" as containing no number at all).
 * Stripping the known "RM" currency marker first sidesteps this rather
 * than trying to out-clever `\b` with lookarounds.
 */
function stripCurrencyMarkers(text: string): string {
  return text.replace(/rm\s?/gi, " ");
}

/**
 * True when every price-shaped number in `text` is one of `allowed` — a
 * number with 3+ digits, or any number with a decimal point, that ISN'T in
 * the allowed set is treated as a potential hallucination and fails
 * validation. Numbers with 1-2 digits and no decimal (e.g. "23%" written
 * as bare "23", a small hashtag count) are checked too, but only against
 * the allowed set — never exempted outright, since a discount percent is
 * exactly this shape.
 */
export function validateGeneratedCaption(text: string, facts: DeskCaptionFacts): boolean {
  const allowed = buildAllowedNumbers(facts);
  const matches = stripCurrencyMarkers(text).match(PRICE_SHAPED_NUMBER_PATTERN) ?? [];

  for (const match of matches) {
    const normalized = match.replace(/,/g, "");

    if (allowed.has(match) || allowed.has(normalized) || allowed.has(String(Number(normalized)))) {
      continue;
    }

    return false;
  }

  return true;
}

interface DeepSeekCaptionEnvelope {
  threads?: unknown;
  x?: unknown;
  tiktok?: unknown;
}

function buildSystemPrompt(): string {
  return [
    "You write short, natural social media captions for Cheapskit, a Malaysian deal-aggregation site.",
    "You are given exact, already-verified facts. You must use ONLY the numbers given to you — never calculate, estimate, or invent a price, discount, saving, or date.",
    "Never claim limited stock, a countdown, or 'cheapest ever' unless that exact claim is explicitly given as a fact.",
    "Avoid excessive hype. Sound like a helpful person sharing a genuinely good find, not an ad.",
    "THREADS: conversational, slightly more descriptive, short paragraphs are fine. Include the link.",
    "X: compact, respects a ~280 character limit, avoid wasted words. Include the link.",
    "TIKTOK: a brief hook-style caption line plus a few relevant hashtags (2-4, not excessive). The link is handled separately by the app, so you may omit it or mention 'link in Cheapskit'.",
    'Respond with ONLY a JSON object: {"threads": "...", "x": "...", "tiktok": "..."}. No other text.',
  ].join("\n");
}

function buildUserPrompt(facts: DeskCaptionFacts): string {
  return JSON.stringify({
    productName: facts.productName,
    currentPrice: formatPrice(facts.currentPrice),
    previousPrice: facts.previousPrice !== null ? formatPrice(facts.previousPrice) : null,
    saving: facts.saving !== null ? formatPrice(facts.saving) : null,
    discountPercent: facts.discountPercent,
    source: facts.source,
    category: facts.category,
    dealReason: facts.dealReason,
    dealScore: facts.dealScore,
    link: facts.destinationUrl,
  });
}

export interface DeskCaptionResult {
  captions: Record<"threads" | "x" | "tiktok", string>;
  source: "deepseek" | "fallback";
}

/**
 * The one entry point. Always resolves — never throws, never leaves the
 * Posting Kit without usable copy (task section 18). Only ever called when
 * the caller (posting-kit-actions.ts) has already determined the cached
 * fingerprint is stale/absent — this function itself has no cache.
 */
export async function generateDeskCaptions(facts: DeskCaptionFacts): Promise<DeskCaptionResult> {
  const fallback = buildFallbackCaptions(facts);
  const fallbackResult: DeskCaptionResult = { captions: { threads: fallback.threads, x: fallback.x, tiktok: fallback.tiktok }, source: "fallback" };

  try {
    const result = await callDeepSeekChatJSON({
      systemPrompt: buildSystemPrompt(),
      userPrompt: buildUserPrompt(facts),
      maxOutputTokens: 600,
      timeoutMs: 12_000,
      operation: "social_desk_caption",
    });

    if (result.status !== "ok" || !result.content) {
      return fallbackResult;
    }

    let parsed: DeepSeekCaptionEnvelope;

    try {
      parsed = JSON.parse(result.content) as DeepSeekCaptionEnvelope;
    } catch {
      return fallbackResult;
    }

    const captions: Record<"threads" | "x" | "tiktok", string> = { threads: "", x: "", tiktok: "" };

    for (const platform of ["threads", "x", "tiktok"] as const) {
      const value = parsed[platform];

      if (typeof value !== "string" || value.trim().length === 0) {
        return fallbackResult; // incomplete envelope — never mix AI + fallback per platform, keep it simple and safe
      }

      if (!validateGeneratedCaption(value, facts)) {
        return fallbackResult; // task section 19: reject the whole set on any hallucinated number
      }

      captions[platform] = value.trim();
    }

    return { captions, source: "deepseek" };
  } catch {
    return fallbackResult;
  }
}

export { DESK_PLATFORMS };
