/**
 * Deterministic retailer credibility classification for a VERIFIED
 * (already fetched + product-identity-matched) search-discovered page —
 * task section 13, corrected per the follow-up credibility-semantics fix.
 * DeepSeek never decides this (task: "Do not let DeepSeek invent retailer
 * credibility"); every rule here is a plain domain check.
 *
 * -----------------------------------------------------------------------------
 * Corrected semantics (read before changing this file again)
 * -----------------------------------------------------------------------------
 * Only THREE outcomes exist for a search-discovered domain — deliberately a
 * narrower vocabulary than market/types.ts's `MarketEvidenceSourceType`:
 *
 *   OFFICIAL_BRAND    — the hostname is confidently the queried brand's own
 *                        domain (razer.com, not "razershop.com.my").
 *   KNOWN_RETAILER     — the hostname is already onboarded/approved in
 *                        Cheapskit (present in `data_sources`) — an admin
 *                        has already vetted it.
 *   UNKNOWN_RETAILER   — EVERYTHING ELSE a discovery provider finds. Being a valid,
 *                        commerce-shaped, Malaysian-looking, or ".my" domain
 *                        proves NOTHING about credibility on its own — no
 *                        heuristic here (shop/store in the URL, an .my TLD,
 *                        "looks like ecommerce") ever upgrades a domain out
 *                        of this bucket. The caller (retail-benchmark-
 *                        provider.ts) MUST discard UNKNOWN_RETAILER before
 *                        it can ever become a `MarketPriceObservation` —
 *                        this module has no opinion on trust beyond the
 *                        classification itself.
 *
 * Mapping to the EXISTING (frozen) `MarketEvidenceSourceType` enum happens
 * only at the caller's final conversion step, and deliberately does NOT map
 * OFFICIAL_BRAND to `OFFICIAL_MY_RRP`: a brand's own domain selling at its
 * OWN CURRENT PRICE is not the same claim as an explicitly labelled
 * Recommended/Suggested Retail Price (RRP/SRP/MSRP), and this module has no
 * way to tell the two apart — retail-fetch.ts's `fetchAndExtractRetailProduct`
 * (frozen this round, "DO NOT TOUCH: retail page fetching") only surfaces a
 * page's CURRENT selling price on `RetailCandidate`, never a distinct
 * reference/RRP field or its evidence type. Fabricating `officialRrp` from a
 * plain current price would misrepresent a fact this codebase cannot
 * actually verify — see retail-benchmark-provider.ts's own doc for how this
 * is handled instead (an OFFICIAL_BRAND candidate's current price becomes a
 * truthful `AUTHORIZED_RETAILER` observation; `officialRrp` is never set
 * from a search-discovered candidate at all, a documented, reported
 * limitation rather than a guess).
 */

export type RetailDomainCredibility = "OFFICIAL_BRAND" | "KNOWN_RETAILER" | "UNKNOWN_RETAILER";

function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function normalizeBrandToken(brand: string): string {
  return brand.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** True when the hostname's own primary label IS the brand itself (razer.com, www.razer.com, razer.com.my, my.razer.com) — never merely a brand NAME appearing somewhere in a longer, unrelated domain (e.g. "razershop.com.my" is a different registrant, not Razer's own site). */
function isOfficialBrandDomain(hostname: string, brand: string): boolean {
  const brandToken = normalizeBrandToken(brand);

  if (brandToken.length === 0) {
    return false;
  }

  const labels = hostname.split(".").filter((label) => label.length > 0);

  return labels.some((label) => label === brandToken);
}

/**
 * A SMALL, explicit, hand-curated list of a brand's genuinely verified
 * official Malaysia domains that do NOT satisfy `isOfficialBrandDomain`'s
 * exact-label rule (e.g. a real authorized regional distributor domain that
 * doesn't literally contain the brand as one of its own dot-separated
 * labels). Keyed by the SAME normalized brand token `isOfficialBrandDomain`
 * uses. Deliberately EMPTY by default — no entry is added here unless it is
 * a genuinely verified fact, never a guess or a plausible-looking domain
 * (task: "Do NOT infer arbitrary domains by substring alone... Keep
 * mappings small and explicit"). Callers may supply their own map (e.g. a
 * future admin-curated source) via ClassifyRetailDomainInput's own
 * `verifiedBrandDomains` — this constant is only the built-in default.
 */
export const DEFAULT_VERIFIED_BRAND_DOMAINS: Readonly<Record<string, readonly string[]>> = {};

export interface ClassifyRetailDomainInput {
  url: string;
  brand: string | null;
  /** Hostnames of retailers Cheapskit has already onboarded via Retailer Scout (data_sources) — a domain an admin has already vetted is KNOWN_RETAILER. */
  knownRetailerHostnames: ReadonlySet<string>;
  /** Explicit brand -> verified official domain(s) overrides, keyed by the same normalized brand token as `isOfficialBrandDomain`. Defaults to DEFAULT_VERIFIED_BRAND_DOMAINS (empty) when omitted. */
  verifiedBrandDomains?: Readonly<Record<string, readonly string[]>>;
}

/**
 * Classifies ONE already-fetched, already-identity-matched candidate's
 * domain. Never throws — an unparseable URL classifies as UNKNOWN_RETAILER
 * (the safe, non-benchmarked default). Deliberately has NO "does this look
 * like a real retailer" heuristic — a domain containing "shop"/"store", an
 * .my TLD, or generic ecommerce shape proves nothing about credibility
 * (task: "Do not upgrade an unknown site merely because..."). A domain that
 * merely CONTAINS the brand name (e.g. "best-razer-shop.example") never
 * qualifies via either the label rule or the explicit override map — both
 * require an EXACT hostname (never a substring) match.
 */
export function classifyRetailDomainCredibility(input: ClassifyRetailDomainInput): RetailDomainCredibility {
  const hostname = hostnameOf(input.url);

  if (hostname === null) {
    return "UNKNOWN_RETAILER";
  }

  if (input.brand) {
    if (isOfficialBrandDomain(hostname, input.brand)) {
      return "OFFICIAL_BRAND";
    }

    const brandToken = normalizeBrandToken(input.brand);
    const verifiedDomains = (input.verifiedBrandDomains ?? DEFAULT_VERIFIED_BRAND_DOMAINS)[brandToken] ?? [];

    if (verifiedDomains.some((verified) => verified.toLowerCase() === hostname)) {
      return "OFFICIAL_BRAND";
    }
  }

  if (input.knownRetailerHostnames.has(hostname)) {
    return "KNOWN_RETAILER";
  }

  return "UNKNOWN_RETAILER";
}
