/**
 * The ONLY MalaysiaMarketPriceProvider implementation today: READ-ONLY
 * reuse of Cheapskit's own already-observed product/listing data (task
 * Part B section 9: "Before adding any paid external service, search
 * Cheapskit's own existing products/listings/merchants/website
 * observations/active/expired deals for the same product/model").
 *
 * -----------------------------------------------------------------------------
 * Audited acquisition gap (task section 18) — read before assuming this is
 * "nationwide Malaysia price coverage"
 * -----------------------------------------------------------------------------
 * Cheapskit's website watcher (src/watcher/, frozen — untouched by this
 * module) only observes prices for retailers an admin has explicitly added
 * via Retailer Scout. For the overwhelming majority of Shopee products this
 * task analyzes, Cheapskit will have ZERO or ONE matching observation —
 * this is expected, not a bug: this codebase has never had a dedicated
 * nationwide price-comparison acquisition pipeline. This provider makes
 * HONEST use of whatever the website watcher happens to already know
 * (never fabricating additional "coverage"), and the benchmark it feeds
 * (src/shopee/market/benchmark.ts) is explicitly designed to report
 * INSUFFICIENT_EVIDENCE/LOW confidence rather than pretend otherwise.
 *
 * A genuinely broad "typical Malaysian price" claim requires a NEW
 * acquisition source this task does not add — see the final report's own
 * "remaining blocker" section. No Google/Bing/Serper/Tavily/search-engine
 * scraping is added here, per explicit instruction.
 *
 * This is READ-ONLY: it only ever SELECTs from `products`/`listings`/
 * `marketplaces`/`merchants` — the SAME tables the website watcher writes,
 * never touched or modified by this module.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { IdentityConfidence, MalaysiaMarketPriceProvider, MarketPriceObservation, MarketPriceProviderResult, MarketPriceQuery } from "./types";

const MAX_CANDIDATE_PRODUCTS = 25;
const SHOPEE_MARKETPLACE_SLUG = "shopee";

/** Same short variant-color list as product-identity.ts — kept as an independent, small copy rather than a cross-module dependency for one 13-word list. */
const VARIANT_COLOR_WORDS = ["black", "white", "red", "blue", "green", "silver", "gold", "grey", "gray", "pink", "purple", "yellow", "orange"];

function findVariantInText(text: string): string | null {
  const lower = text.toLowerCase();

  return VARIANT_COLOR_WORDS.find((color) => new RegExp(`\\b${color}\\b`, "i").test(lower)) ?? null;
}

/**
 * Never compares unrelated products (task section 7). A candidate whose
 * name doesn't even mention the queried brand, or whose OWN mentioned
 * variant conflicts with the queried one, is LOW confidence and dropped
 * before its listings are ever fetched.
 */
export function classifyIdentityConfidence(candidateName: string, query: MarketPriceQuery): IdentityConfidence {
  const name = candidateName.toLowerCase();
  const brand = query.brand?.toLowerCase().trim();

  if (!brand || !name.includes(brand)) {
    return "LOW";
  }

  if (query.variant) {
    const candidateVariant = findVariantInText(name);

    if (candidateVariant && candidateVariant !== query.variant.toLowerCase()) {
      return "LOW";
    }
  }

  // An explicit model code is the strongest identity there is, so when the query carries one it DECIDES the match:
  // the candidate must name that exact code (whole token(s); a longer/different suffix is a different product). A page
  // that only matches the product family — or names a different code — is LOW, never ambiguous-MEDIUM.
  if (query.modelNumber && query.modelNumber.trim() !== "") {
    return candidateNamesModelCode(name, query.modelNumber) ? "HIGH" : "LOW";
  }

  const model = query.model?.toLowerCase().trim();

  return model && name.includes(model) ? "HIGH" : "MEDIUM";
}

/**
 * True when `text` contains `code` as exact whole token(s): "WH-1000XM6", "WH 1000XM6" and "wh1000xm6" all match, but
 * "AHXP18YMD-W" / "AHXP18YMDX" do not match "AHXP18YMD". Runs of up to three adjacent words are joined so
 * hyphen/space spelling differences do not matter, while token boundaries still stop suffix/prefix extensions.
 */
export function candidateNamesModelCode(text: string, code: string): boolean {
  const target = code.toLowerCase().replace(/[^a-z0-9]/g, "");

  if (target === "") return false;

  // Words keep their inner hyphens ("AHXP18YMD-W" is ONE word, so the "-W" suffix makes it a different code); only then
  // are separators dropped for comparison.
  const tokens = text.toLowerCase().split(/[^a-z0-9-]+/).map((word) => word.replace(/[^a-z0-9]/g, "")).filter(Boolean);

  for (let start = 0; start < tokens.length; start += 1) {
    let joined = "";

    for (let end = start; end < Math.min(tokens.length, start + 3); end += 1) {
      joined += tokens[end];

      if (joined === target) return true;
      if (joined.length >= target.length) break;
    }
  }

  return false;
}

function toNumber(value: unknown): number | null {
  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

interface RawProductRow {
  id: string;
  name: string;
}

interface RawListingRow {
  product_id: string;
  current_price: number | string;
  product_url: string;
  stock_status: string | null;
  updated_at: string;
  marketplace: { slug: string; name: string } | null;
  merchant: { name: string; is_official: boolean } | null;
}

/**
 * Fetches independent Malaysia market observations from Cheapskit's own
 * already-observed data. Fails OPEN (returns zero observations, never
 * throws) on any query error — market benchmarking is an enhancement on
 * top of the deterministic deal filter, never a hard dependency the whole
 * analysis can be broken by.
 */
export async function fetchExistingCheapskitMarketObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult> {
  if (!query.brand) {
    return { observations: [] };
  }

  let productRows: RawProductRow[];

  try {
    const { data, error } = await supabaseAdmin.from("products").select("id, name").ilike("brand", `%${query.brand}%`).limit(MAX_CANDIDATE_PRODUCTS);

    if (error) {
      throw error;
    }

    productRows = (data ?? []) as RawProductRow[];
  } catch (error) {
    console.error("[shopee-market] existing-data product lookup failed:", error);

    return { observations: [] };
  }

  const confidenceByProductId = new Map<string, IdentityConfidence>();
  const productNameById = new Map<string, string>();

  for (const row of productRows) {
    const confidence = classifyIdentityConfidence(row.name, query);

    productNameById.set(row.id, row.name);

    if (confidence !== "LOW") {
      confidenceByProductId.set(row.id, confidence);
    }
  }

  if (confidenceByProductId.size === 0) {
    return { observations: [] };
  }

  let listingRows: RawListingRow[];

  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select(
        `
          product_id,
          current_price,
          product_url,
          stock_status,
          updated_at,
          marketplace:marketplaces!inner ( slug, name ),
          merchant:merchants ( name, is_official )
        `
      )
      .eq("is_active", true)
      .in("product_id", [...confidenceByProductId.keys()]);

    if (error) {
      throw error;
    }

    listingRows = (data ?? []) as unknown as RawListingRow[];
  } catch (error) {
    console.error("[shopee-market] existing-data listing lookup failed:", error);

    return { observations: [] };
  }

  const observations: MarketPriceObservation[] = [];

  for (const row of listingRows) {
    // Independent Malaysia sources only — a different Shopee seller's own
    // listing is not independent evidence for judging THIS Shopee deal.
    if (!row.marketplace || row.marketplace.slug === SHOPEE_MARKETPLACE_SLUG) {
      continue;
    }

    const price = toNumber(row.current_price);

    if (price === null || price <= 0) {
      continue;
    }

    // No source URL = this observation can never be used (task: "No source
    // URL = observation cannot be used for the final benchmark") — skipped
    // here too, not just at benchmark time, so a URL-less row is never even
    // retained in the returned observation list.
    if (typeof row.product_url !== "string" || row.product_url.trim().length === 0) {
      continue;
    }

    observations.push({
      merchantName: row.merchant?.name ?? row.marketplace.name,
      productTitle: productNameById.get(row.product_id) ?? null,
      url: row.product_url,
      price,
      availability: row.stock_status === "out_of_stock" ? "out_of_stock" : "in_stock",
      sourceType: row.merchant?.is_official ? "AUTHORIZED_RETAILER" : "MARKETPLACE",
      observedAt: row.updated_at,
      identityConfidence: confidenceByProductId.get(row.product_id) ?? "MEDIUM",
    });
  }

  return { observations };
}

export function createExistingCheapskitDataProvider(): MalaysiaMarketPriceProvider {
  return {
    providerName: "cheapskit-existing-data",
    fetchObservations: fetchExistingCheapskitMarketObservations,
  };
}
