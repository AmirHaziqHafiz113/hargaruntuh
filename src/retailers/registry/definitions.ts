/**
 * The Malaysian retailer universe as DATA. Importing this file pulls in nothing else (no providers, no ingestion), so it
 * is safe for admin pages and pure policy code. Nothing here was probed: `feasibility` is an honest classification of
 * what is realistic, and `PROVIDER_POSSIBLE` means "an HTML-fetch retailer source could be onboarded and tried", not
 * "it works".
 *
 * Adding a retailer = adding one entry. Acquisition for HTML_FETCH retailers reuses the existing web-crawl onboarding
 * (a data_sources row), so no new pipeline code is needed.
 */

import type { AcquisitionCostClass, RetailerBudgetPolicy, RetailerCapability, RetailerDefinition } from "../types";

const budget = (costClass: AcquisitionCostClass, overrides: Partial<RetailerBudgetPolicy> = {}): RetailerBudgetPolicy => ({
  costClass,
  perRunRequests: costClass === "PAID" ? 4 : 8,
  dailyRequests: costClass === "PAID" ? 40 : 200,
  detailRequestEstimate: 1,
  discoveryRequestEstimate: costClass === "PAID" ? 2 : 3,
  cooldownMinutes: costClass === "PAID" ? 360 : 60,
  timeoutMs: 6000,
  retryLimit: 1,
  ...overrides,
});

const HTML_BASIC: readonly RetailerCapability[] = ["DISCOVERY_SEARCH", "PRODUCT_DETAIL", "PRICE", "STOCK", "IMAGE"];

const direct = (def: Pick<RetailerDefinition, "id" | "displayName" | "domain" | "feasibility" | "sourcePriority" | "notes"> & Partial<RetailerDefinition>): RetailerDefinition => ({
  country: "MY",
  kind: "direct",
  domainConfirmed: false,
  discoveryMode: def.feasibility === "BLOCKED_OR_UNKNOWN" || def.feasibility === "MANUAL_ONLY" ? "MANUAL_IMPORT" : "SEARCH_DISCOVERY",
  detailMode: def.feasibility === "BLOCKED_OR_UNKNOWN" || def.feasibility === "MANUAL_ONLY" ? "MANUAL_IMPORT" : "HTML_FETCH",
  capabilities: def.feasibility === "BLOCKED_OR_UNKNOWN" || def.feasibility === "MANUAL_ONLY" ? ["PRICE"] : HTML_BASIC,
  // Not onboarded yet => disabled. Enabling requires onboarding a source (existing /admin retailer onboarding).
  enabled: false,
  discoveryEnabled: false,
  detailEnabled: false,
  affiliate: { state: "UNKNOWN", network: null },
  evidenceEligible: true,
  budget: budget("FREE_FETCH"),
  providerId: def.feasibility === "BLOCKED_OR_UNKNOWN" || def.feasibility === "MANUAL_ONLY" ? "manual" : "html-fetch",
  marketplaceSlug: null,
  ...def,
});

export const RETAILER_DEFINITIONS: readonly RetailerDefinition[] = [
  {
    id: "shopee-my",
    displayName: "Shopee Malaysia",
    domain: "shopee.com.my",
    domainConfirmed: true,
    country: "MY",
    kind: "marketplace",
    feasibility: "READY_EXISTING",
    discoveryMode: "APIFY",
    detailMode: "APIFY",
    capabilities: ["DISCOVERY_SEARCH", "PRODUCT_DETAIL", "PRICE", "ORIGINAL_PRICE", "STOCK", "IMAGE", "BRAND", "RATING", "REVIEW_COUNT", "PROMOTION", "VOUCHER", "AFFILIATE_LINK"],
    enabled: true,
    discoveryEnabled: true,
    detailEnabled: true,
    affiliate: { state: "MARKETPLACE_AFFILIATE", network: "Shopee Affiliate" },
    sourcePriority: 10,
    // A marketplace is never independent market evidence (Stage 11); its seller original_price is never evidence at all.
    evidenceEligible: false,
    budget: budget("PAID", { perRunRequests: 6, dailyRequests: 24, detailRequestEstimate: 2, discoveryRequestEstimate: 2, cooldownMinutes: 240, timeoutMs: 15000 }),
    providerId: "shopee-bridge",
    marketplaceSlug: "shopee-my",
    notes: "Existing production source (Apify discovery + verification pipeline, manual extension captures). Its listings are never independent evidence for other listings.",
  },
  direct({ id: "senheng", displayName: "Senheng", domain: "senheng.com.my", domainConfirmed: true, feasibility: "READY_EXISTING", sourcePriority: 20, enabled: true, discoveryEnabled: true, detailEnabled: true, notes: "Existing web-crawl retailer source. Evidence-eligible; affiliate programme not configured." }),
  direct({ id: "senq", displayName: "SenQ", domain: "senq.com.my", domainConfirmed: true, feasibility: "READY_EXISTING", sourcePriority: 21, enabled: true, discoveryEnabled: true, detailEnabled: true, notes: "Existing web-crawl retailer source (same group as Senheng — group listings are not double-counted as independent evidence)." }),
  direct({ id: "harvey-norman", displayName: "Harvey Norman Malaysia", domain: "harveynorman.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 30, notes: "Large electronics/appliance retailer. HTML-fetch onboarding is plausible; not probed." }),
  direct({ id: "courts", displayName: "COURTS Malaysia", domain: "courts.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 31, notes: "Appliance/electronics retailer. HTML-fetch onboarding is plausible; not probed." }),
  direct({ id: "tbm", displayName: "TBM Online", domain: "tbm.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 40, notes: "Appliance retailer; not probed." }),
  direct({ id: "urban-republic", displayName: "Urban Republic", domain: "urbanrepublic.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 41, notes: "Electronics retailer; not probed." }),
  direct({ id: "machines", displayName: "Machines", domain: "machines.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 42, notes: "Apple reseller; not probed." }),
  direct({ id: "switch", displayName: "Switch", domain: "switch.com.my", feasibility: "PROVIDER_POSSIBLE", sourcePriority: 43, notes: "Apple reseller; not probed." }),
  direct({ id: "directd", displayName: "DirectD", domain: "directd.com.my", feasibility: "BLOCKED_OR_UNKNOWN", sourcePriority: 50, notes: "Feasibility unknown; manual import only until probed." }),
  direct({ id: "all-it", displayName: "ALL IT Hypermarket", domain: null, feasibility: "BLOCKED_OR_UNKNOWN", sourcePriority: 51, notes: "Domain and feasibility to be confirmed at onboarding." }),
  direct({ id: "thunder-match", displayName: "Thunder Match (TMT)", domain: "thundermatch.com", feasibility: "BLOCKED_OR_UNKNOWN", sourcePriority: 52, notes: "Gaming/PC retailer; feasibility unknown." }),
  {
    id: "lazada-my",
    displayName: "Lazada Malaysia",
    domain: "lazada.com.my",
    domainConfirmed: false,
    country: "MY",
    kind: "marketplace",
    feasibility: "AFFILIATE_ONLY",
    discoveryMode: "MANUAL_EXTENSION",
    detailMode: "MANUAL_EXTENSION",
    capabilities: ["PRICE", "AFFILIATE_LINK"],
    enabled: false,
    discoveryEnabled: false,
    detailEnabled: false,
    affiliate: { state: "NETWORK_AFFILIATE", network: "to be confirmed" },
    sourcePriority: 60,
    evidenceEligible: false,
    budget: budget("FREE_DB"),
    providerId: "manual",
    marketplaceSlug: null,
    notes: "Marketplace. Realistic as an affiliate destination via manual capture; no data access assumed. Marketplaces are not independent evidence.",
  },
  direct({ id: "official-brand-stores", displayName: "Retailer-owned official stores", domain: null, feasibility: "MANUAL_ONLY", sourcePriority: 70, notes: "Brand/official stores handled case by case (manual import).", evidenceEligible: true }),
];
