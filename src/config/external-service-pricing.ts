/**
 * Centralized external-service pricing config (task Part D section 10) —
 * the ONE place cost-per-unit assumptions live, so the Admin Cost
 * dashboard never hardcodes a price inline. Every figure here is a rate
 * this codebase applies to REAL usage counts (src/config/external-service-pricing.test.ts
 * covers the arithmetic) — it never estimates usage itself.
 *
 * Pricing changes over time and is NOT fetched from a live pricing API —
 * every UI surface reading these numbers must label the result "Estimated
 * API Cost," never "Actual Invoice" (task's own explicit instruction).
 *
 * USD only: no FX rate is configured anywhere in this codebase (audited —
 * confirmed absent from src/config and src/lib) and DeepSeek/Tavily both
 * bill in USD, so a live FX dependency would be a new integration this
 * task does not add. Cost figures render in USD only.
 *
 * DeepSeek cost is computed from REAL, provider-reported RECORDED TOKENS
 * (input/output counts DeepSeek's own API response returns per call — see
 * src/ai/deepseek/client.ts's `usage` field). Tavily cost is computed from
 * a DOCUMENTED CREDIT ASSUMPTION, not a provider-reported figure — see
 * TAVILY_PRICING's own doc. Neither is ever an ACTUAL PROVIDER INVOICE;
 * both are estimates, and every UI surface must say so.
 */

export const COST_CURRENCY = "USD" as const;

/** DeepSeek chat-completions pricing, USD per MILLION tokens. Update here when DeepSeek's published pricing changes — never inline elsewhere. */
export const DEEPSEEK_PRICING = {
  /** Standard (non-cache-hit) input tokens. */
  inputPerMillionUsd: 0.27,
  /** Cache-hit input tokens — cheaper; used only when the usage row actually reports a cache-hit count (see the DeepSeek client's own doc: this codebase does not currently parse a cache-hit field from the API response, so this rate is unused until that's captured). */
  cachedInputPerMillionUsd: 0.07,
  outputPerMillionUsd: 1.10,
} as const;

/**
 * Tavily search pricing — a DOCUMENTED ASSUMPTION, not a value read from
 * the API response (accuracy-hardening pass, task Part E section 5:
 * Tavily's response shape returns no credit/cost field at all — audited,
 * confirmed absent — so credits consumed can never be read as fact here).
 *
 * Every current call in this codebase (src/shopee/market/tavily/client.ts)
 * hardcodes `search_depth: "basic"` — Tavily's own published pricing bills
 * a "basic" search at exactly 1 credit (an "advanced" search, which this
 * codebase never requests, is 2). Because that request shape is fixed and
 * never varies per call site, "1 credit per logged search" is a safe,
 * deterministic assumption to apply here — but it is still an assumption
 * about Tavily's billing, not a fact this codebase observed. Every UI
 * surface using this MUST say "Estimated Tavily Cost" with the
 * "estimated from recorded searches using the configured per-search credit
 * assumption" wording, never "Actual" — if Tavily's request shape or
 * pricing model ever changes, update `creditsPerSearch` here, in exactly
 * one place.
 */
export const TAVILY_PRICING = {
  usdPerCredit: 0.008,
  /** See this const's own doc — assumes every logged search used `search_depth: "basic"`, true for every call site today. */
  creditsPerSearch: 1,
} as const;

export function estimateDeepSeekCostUsd(inputTokens: number, outputTokens: number, cachedInputTokens = 0): number {
  const standardInputTokens = Math.max(0, inputTokens - cachedInputTokens);

  return (
    (standardInputTokens / 1_000_000) * DEEPSEEK_PRICING.inputPerMillionUsd +
    (cachedInputTokens / 1_000_000) * DEEPSEEK_PRICING.cachedInputPerMillionUsd +
    (outputTokens / 1_000_000) * DEEPSEEK_PRICING.outputPerMillionUsd
  );
}

export function estimateTavilyCostUsd(searchCount: number): number {
  return searchCount * TAVILY_PRICING.creditsPerSearch * TAVILY_PRICING.usdPerCredit;
}

/** `$0.0031` / `$1.24` style formatting — never rounds a tiny cost to `$0.00` silently; shows a sensible number of decimals based on magnitude. */
export function formatEstimatedCostUsd(amountUsd: number): string {
  if (amountUsd === 0) {
    return "$0.00";
  }

  const decimals = amountUsd < 0.01 ? 4 : 2;

  return `$${amountUsd.toFixed(decimals)}`;
}
