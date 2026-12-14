/**
 * AI phrasing for marketing copy. DeepSeek is a COPYWRITER, never a decision maker: it is only reached for a deal the
 * deterministic gates already approved, it receives structured verified facts only, and everything it returns is
 * re-validated claim-by-claim (claims.ts) before it can be stored. On any failure the deterministic renderer is used.
 *
 * The model writes with a {{LINK}} placeholder; the real Cheapskit destination (which carries the campaign id minted
 * at insert time) is substituted afterwards, then the final text is validated. One request covers every platform.
 */

import { ACTIVE_MARKETING_PLATFORMS, MARKETING_CHANNELS } from "./channels";
import { validateCopy, type ClaimFacts } from "./claims";
import type { CopyInput } from "./render/shared";
import { pickVariant } from "./render/shared";
import type { MarketingAngle, MarketingPlatform, RenderedCopy, VerifiedEconomics } from "./types";

export const LINK_PLACEHOLDER = "{{LINK}}";

export interface AiCopyRequest {
  title: string;
  brand: string | null;
  merchant: string;
  currentPrice: number;
  economics: VerifiedEconomics;
  angle: MarketingAngle;
  evidence: string[];
  platforms: readonly MarketingPlatform[];
}

export type AiTemplates = Partial<Record<MarketingPlatform, string>>;

export interface AiCallResult {
  status: string;
  content?: string;
}

export type AiCaller = (input: { systemPrompt: string; userPrompt: string; maxOutputTokens: number; timeoutMs: number; operation: string }) => Promise<AiCallResult>;

const SYSTEM_PROMPT = [
  "You write short social media posts for Cheapskit, a Malaysian deal site. You only PHRASE verified facts; you never decide anything.",
  "Use ONLY the numbers in the facts, formatted like RM1,299. Never calculate, estimate, round differently or invent a price, saving, percentage or date.",
  "Make ONLY the claim named in `angle` and supported by `evidence`. Do not claim lowest-ever, limited stock, selling fast, urgency, popularity, vouchers, free shipping or guarantees unless the matching fact is present in `allowedClaims`.",
  `Include the literal token ${LINK_PLACEHOLDER} exactly once where the link belongs. No other URLs.`,
  "Respect each platform's maxLength (counted in characters) and its tone. At most 2 hashtags.",
  'Reply with ONLY JSON like {"x":"...","threads":"..."} containing just the requested platforms.',
].join("\n");

function allowedClaims(e: VerifiedEconomics): string[] {
  const claims: string[] = [];

  if (e.historicalLow === "all_time_observed") claims.push("lowest price Cheapskit has tracked");
  if (e.historicalLow === "90_day") claims.push("lowest price in the last 90 days");
  if (e.belowMarketRm !== null) claims.push("priced below other Malaysian retailers");
  if (e.reference !== null) claims.push("below its usual price");
  if (e.endsWithin24h) claims.push("deal ends within 24 hours");
  if (e.lowStock) claims.push("listing reports low stock");

  return claims;
}

export function buildAiUserPrompt(request: AiCopyRequest): string {
  const e = request.economics;

  return JSON.stringify({
    product: request.title,
    brand: request.brand,
    merchant: request.merchant,
    currentPrice: request.currentPrice,
    usualPrice: e.reference,
    savingRm: e.savingRm,
    savingPercent: e.savingPct,
    typicalPriceAtOtherRetailers: e.marketMedian,
    angle: request.angle,
    evidence: request.evidence,
    allowedClaims: allowedClaims(e),
    platforms: Object.fromEntries(request.platforms.map((platform) => [platform, { maxLength: MARKETING_CHANNELS[platform].maxLength, tone: MARKETING_CHANNELS[platform].tone }])),
  });
}

/**
 * One structured DeepSeek request for every requested platform. Resolves to null on ANY problem (not configured,
 * outage, bad JSON, wrong shape) — the caller then falls back to deterministic copy. The caller is responsible for the
 * per-run call cap; this function makes at most one request.
 */
export async function requestAiTemplates(request: AiCopyRequest, call: AiCaller): Promise<AiTemplates | null> {
  try {
    const result = await call({ systemPrompt: SYSTEM_PROMPT, userPrompt: buildAiUserPrompt(request), maxOutputTokens: 500, timeoutMs: 12_000, operation: "marketing_copy" });

    if (result.status !== "ok" || !result.content) return null;

    const parsed = JSON.parse(result.content) as Record<string, unknown>;
    const templates: AiTemplates = {};

    for (const platform of request.platforms) {
      const value = parsed[platform];

      if (typeof value === "string" && value.includes(LINK_PLACEHOLDER) && value.split(LINK_PLACEHOLDER).length === 2) templates[platform] = value.trim();
    }

    return Object.keys(templates).length > 0 ? templates : null;
  } catch {
    return null;
  }
}

export interface FinalizeArgs {
  platform: MarketingPlatform;
  input: CopyInput;
  claimFacts: ClaimFacts;
  template?: string;
  /** Force a specific wording variant (the desk's "regenerate" rotates it). */
  variant?: number;
}

/** Final copy for one platform: validated AI phrasing if it passes, otherwise the validated deterministic renderer. */
export function finalizeCopy({ platform, input, claimFacts, template, variant: forcedVariant }: FinalizeArgs): RenderedCopy {
  const variant = forcedVariant ?? pickVariant(`${input.dealId}|${platform}`);

  if (template) {
    const text = template.replace(LINK_PLACEHOLDER, input.destinationUrl);
    const validation = validateCopy(text, claimFacts);

    if (validation.valid) return { platform, text, source: "ai", validation, variant };
  }

  const text = MARKETING_CHANNELS[platform].render(input, variant);

  return { platform, text, source: "deterministic", validation: validateCopy(text, claimFacts), variant };
}

export { ACTIVE_MARKETING_PLATFORMS };
