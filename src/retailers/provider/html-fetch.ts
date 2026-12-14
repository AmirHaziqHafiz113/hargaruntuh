/**
 * The generic HTML-fetch provider. A new direct retailer needs NO code of its own: it is a registry entry, and its pages
 * are read by the existing safe fetch + product extraction (JSON-LD / meta) — the same primitives the web-crawl pipeline
 * and Stage 11 retail acquisition already use. The fetcher is injected so tests (and anything that must not touch the
 * network) never reach it; the default is imported lazily.
 */

import type { NormalizedListing } from "@/ingestion/types";

import type { ProviderResult, RetailerDefinition } from "../types";
import { capabilitySet, emptyResult, spendBudget, type ProductRef, type RetailerProvider } from "./contract";

/** What the existing extractor yields for one product page (shopee/market/retail-types.ts RetailCandidate, narrowed). */
export interface ExtractedProduct {
  merchant: string;
  title: string;
  url: string;
  currentPrice: number;
  currency: string;
  availability: "in_stock" | "out_of_stock" | "unknown";
}

export type ProductFetcher = (ref: ProductRef, def: RetailerDefinition, timeoutMs: number) => Promise<{ ok: true; product: ExtractedProduct } | { ok: false; reason: "fetch_failed" | "not_a_product" | "no_price"; failure?: string }>;

function productIdFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const tail = parsed.pathname.split("/").filter(Boolean).pop() ?? parsed.pathname;

    return `${parsed.hostname}${tail ? `:${tail}` : ""}`.slice(0, 120);
  } catch {
    return url.slice(0, 120);
  }
}

/** Pure: maps an extracted product page into the engine's NormalizedListing. Throws on unusable input (price, URL). */
export function normalizeExtractedProduct(def: RetailerDefinition, raw: unknown): NormalizedListing {
  const product = raw as Partial<ExtractedProduct> | null;

  if (!product || typeof product.title !== "string" || product.title.trim() === "" || typeof product.url !== "string") throw new Error("missing_title_or_url");
  if (typeof product.currentPrice !== "number" || !Number.isFinite(product.currentPrice) || product.currentPrice <= 0) throw new Error("price_missing");
  if (!def.marketplaceSlug) throw new Error("retailer_not_onboarded");

  return {
    marketplaceSlug: def.marketplaceSlug,
    externalProductId: productIdFromUrl(product.url),
    title: product.title.trim(),
    externalMerchantId: def.id,
    merchantName: def.displayName,
    currentPrice: product.currentPrice,
    currency: product.currency || "MYR",
    productUrl: product.url,
    stockStatus: product.availability ?? "unknown",
  };
}

async function defaultFetcher(): Promise<ProductFetcher> {
  const { fetchAndExtractRetailProduct } = await import("@/shopee/market/retail-fetch");
  const { createSingleFetchBudget } = await import("@/ingestion/adapters/web-crawl/discovery/fetch");

  return async (ref, def, timeoutMs) => {
    const hostname = new URL(ref.url).hostname;
    const result = await fetchAndExtractRetailProduct({ url: ref.url, hostname, merchantName: def.displayName, budget: createSingleFetchBudget(1), timeoutMs, maxRedirects: 1, maxResponseBytes: 1_500_000 });

    return result.ok
      ? { ok: true, product: { merchant: def.displayName, title: result.candidate.title, url: result.candidate.url, currentPrice: result.candidate.currentPrice, currency: result.candidate.currency, availability: result.candidate.availability } }
      : { ok: false, reason: result.reason, failure: result.reason === "fetch_failed" ? result.failure : undefined };
  };
}

export function createHtmlFetchProvider(def: RetailerDefinition, fetcher?: ProductFetcher): RetailerProvider {
  return {
    retailerId: def.id,
    capabilities: capabilitySet(def),
    async fetchProduct(ref, budget): Promise<ProviderResult<unknown>> {
      if (!spendBudget(budget, def.budget.detailRequestEstimate)) return emptyResult("BUDGET_EXHAUSTED", "per_run_cap");

      const read = fetcher ?? (await defaultFetcher());
      const result = await read(ref, def, def.budget.timeoutMs);

      if (result.ok) {
        if (result.product.availability === "out_of_stock") return { outcome: "OUT_OF_STOCK", data: result.product, requestsUsed: def.budget.detailRequestEstimate, detail: null };

        return { outcome: "SUCCESS", data: result.product, requestsUsed: def.budget.detailRequestEstimate, detail: null };
      }

      const failure = result.failure ?? "";
      const outcome = result.reason === "no_price" ? "PRICE_MISSING" : result.reason === "not_a_product" ? "PARSER_FAILED" : /403|401|redirect/.test(failure) ? "BLOCKED" : /429|timeout/.test(failure) ? "RATE_LIMITED" : "PARSER_FAILED";

      return { outcome, data: null, requestsUsed: def.budget.detailRequestEstimate, detail: result.failure ?? result.reason };
    },
    normalize: (raw) => normalizeExtractedProduct(def, raw),
  };
}
