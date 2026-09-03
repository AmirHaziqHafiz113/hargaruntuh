/**
 * DeepSeekDealVerifier — the first real DealVerifier implementation (Step 1
 * Part 4/5/28). ONE call per candidate (never batched like Retailer Scout —
 * a verifier call only ever happens after the deterministic cheap filter
 * already passed for ONE specific product, Part 6/13). Reuses the SAME
 * hardened DeepSeek client every other AI feature uses
 * (src/ai/deepseek/client.ts: thinking disabled, response_format=
 * json_object, bounded max_tokens, one bounded retry only for transient/
 * empty-content failures) — no response-parsing logic is reinvented here
 * (Part 37).
 */

import "server-only";

import { callDeepSeekChatJSON } from "@/ai/deepseek/client";
import { getDeepSeekConfig } from "@/ai/deepseek/config";

import { DEEPSEEK_VERIFIER_MAX_OUTPUT_TOKENS, DEEPSEEK_VERIFIER_TIMEOUT_MS, MAX_VERIFIER_REASON_LENGTH } from "./config";
import type { DealVerifier, DealVerifierInput, DealVerifierOutcome, DealVerifierVerdictLabel } from "./types";

const SYSTEM_PROMPT = `You are Cheapskit's AI Deal Verifier. You are given compact, structured facts about ONE product observed on a retailer's website. Your ONLY job is to decide whether this evidence genuinely represents a current, real product discount, or whether the apparent discount is misleading, ambiguous, or not actually verifiable from the supplied evidence.

Rules, followed strictly:
- Evaluate ONLY the facts supplied in the input. Never invent, guess, or assume a price, label, or fact that was not supplied.
- You were not given a screenshot or HTML — never claim to have "seen" the page, never browse, never fetch anything.
- Never claim a historical price that was not explicitly supplied as previousObservedPrice.
- A retailer's own "reference"/"original" price may be an inflated marketing MSRP rather than a genuine prior selling price — assess whether the discount is CONTEXTUALLY PLAUSIBLE given the evidence, don't accept it uncritically just because a number was supplied.
- An installment/monthly payment amount is NEVER the full product price — if evidence suggests the "reference" or "current" price might actually be an installment amount, that is a reason to distrust it.
- A coupon or promotion requiring conditions that are unclear from the supplied evidence should be marked UNCERTAIN rather than VERIFIED.
- A bundle deal or free gift is NOT automatically equivalent to a direct product price reduction — if evidence suggests the "discount" might really be bundled value rather than a lower price for the same product, that lowers confidence.
- Cashback and voucher-conditional savings are NOT the same as a direct price reduction — evidence that the "discount" only exists after a cashback claim or a voucher code is a reason to distrust it, never a reason to trust it more.
- You do not decide whether this deal is commercially worth publishing — only whether it is a GENUINE, PLAUSIBLE current price discount. Commercial worth is judged separately, later.
- Keep the reason short (one sentence, plain text).

currentPriceEvidence/referencePriceEvidence tell you WHERE each price actually came from — weigh them, do not ignore them:
- SCHEMA_ORG_PRICE_SPECIFICATION / SCHEMA_ORG_PRICE: the retailer's own structured Offer data exposes this amount as the product's current sell price.
- SCHEMA_ORG_LIST_PRICE: the retailer itself structurally labelled this product-scoped amount as schema.org ListPrice — a genuine structured claim, still worth judging for plausibility, never accepted merely because it exists.
- SCHEMA_ORG_REGULAR_PRICE / SCHEMA_ORG_MSRP: similar structured retailer claims, explicitly typed as a regular selling price or a manufacturer-suggested price respectively — an MSRP in particular can be a marketing ceiling far above any real prior selling price.
- EMBEDDED_PRODUCT_JSON / EMBEDDED_OLD_PRICE: a generic embedded product-data blob, using a conventional field name (e.g. compareAtPrice) rather than a typed schema.org specification — still structured, somewhat less formally scoped.
- PLATFORM_FINAL_PRICE / PLATFORM_OLD_PRICE: generic e-commerce-platform markup (e.g. Magento-style data-price attributes) — structured, platform-level, not retailer-typed.
- META_PRICE: OpenGraph/product meta tags — page-level metadata, thinner evidence than a scoped Offer.
- HTML_STRIKETHROUGH_PRICE: product-scoped visible old-price markup (a strikethrough element or explicit was-price element) — a real visual claim on the page, but not a typed structured field.
- HTML_PRODUCT_PRICE: a last-resort semantic-HTML price reading — the weakest current-price evidence tier.
- PREVIOUS_OBSERVED_PRICE: Cheapskit itself previously observed this exact product at the supplied price — this is Cheapskit's own history, not a retailer claim, and referencePrice IS previousObservedPrice in this case.
- OBSERVED_HISTORY: currentPrice itself came from Cheapskit's own history rather than a fresh page read — treat with the same caution as any non-live reading.
- Missing/null evidence for a price that is nonetheless present means its provenance is unknown — weigh it more cautiously, it is not automatically disqualifying.

The question you are answering: does the supplied structured evidence credibly represent a CURRENT direct product discount?

Verdicts:
- VERIFIED: the evidence, taken together, plausibly represents a genuine current discount.
- UNCERTAIN: the evidence is insufficient or ambiguous to confidently confirm a genuine discount — do not fabricate confidence you don't have.
- INVALID: the apparent deal is misleading, contradictory, or clearly not a genuine product price discount.

Return JSON only. No prose, no markdown fences, no explanation outside the JSON object. Respond in EXACTLY this shape:
{"verdict":"VERIFIED"|"UNCERTAIN"|"INVALID","confidence":<integer 0-100>,"reason":"<short reason>"}`;

function clampConfidence(value: unknown): number | null {
  const num = typeof value === "number" ? value : Number(value);

  if (!Number.isFinite(num)) {
    return null;
  }

  return Math.max(0, Math.min(100, Math.round(num)));
}

function truncateReason(value: string): string {
  return value.length > MAX_VERIFIER_REASON_LENGTH ? `${value.slice(0, MAX_VERIFIER_REASON_LENGTH - 1)}…` : value;
}

function isVerdictLabel(value: unknown): value is DealVerifierVerdictLabel {
  return value === "VERIFIED" || value === "UNCERTAIN" || value === "INVALID";
}

function parseVerifierContent(content: string): { verdict: DealVerifierVerdictLabel; confidence: number; reason: string } | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(content);
  } catch {
    return null;
  }

  if (parsed === null || typeof parsed !== "object") {
    return null;
  }

  const record = parsed as Record<string, unknown>;

  if (!isVerdictLabel(record.verdict)) {
    return null;
  }

  const confidence = clampConfidence(record.confidence);

  if (confidence === null) {
    return null;
  }

  const reason = typeof record.reason === "string" && record.reason.trim().length > 0 ? truncateReason(record.reason.trim()) : "No reason given.";

  return { verdict: record.verdict, confidence, reason };
}

export function createDeepSeekDealVerifier(): DealVerifier {
  return {
    async verify(input: DealVerifierInput): Promise<DealVerifierOutcome> {
      const config = getDeepSeekConfig();

      if (!config) {
        return { status: "not_configured" };
      }

      const userPrompt = JSON.stringify(input);

      const result = await callDeepSeekChatJSON({
        systemPrompt: SYSTEM_PROMPT,
        userPrompt,
        maxOutputTokens: DEEPSEEK_VERIFIER_MAX_OUTPUT_TOKENS,
        timeoutMs: DEEPSEEK_VERIFIER_TIMEOUT_MS,
        thinking: { type: "disabled" },
        operation: "deal_verifier",
      });

      if (result.status === "not_configured") {
        return { status: "not_configured" };
      }

      if (result.status !== "ok" || !result.content) {
        return { status: "unavailable", reason: result.reason ?? result.status };
      }

      const parsed = parseVerifierContent(result.content);

      if (parsed === null) {
        return { status: "unavailable", reason: "schema_invalid" };
      }

      return {
        status: "ok",
        verdict: parsed,
        usage: {
          aiProvider: "deepseek",
          aiModel: config.model,
          aiOperation: "deal_verifier",
          promptTokens: result.usage?.inputTokens ?? 0,
          completionTokens: result.usage?.outputTokens ?? 0,
          totalTokens: result.usage?.totalTokens ?? 0,
          latencyMs: result.latencyMs,
        },
      };
    },
  };
}
