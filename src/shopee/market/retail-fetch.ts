/**
 * Bounded fetch -> extract primitive for ONE retail candidate product page —
 * task's own "reuse existing extraction" instruction. Read-only, no watcher
 * state mutation: this calls the EXACT SAME `safeFetchText`/
 * `extractProductFromHtml` the frozen web-crawl discovery pipeline already
 * uses for its own product pages, just invoked on-demand for one URL at a
 * time instead of as part of a scheduled crawl run.
 */

import "server-only";

import type { FetchBudget } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { safeFetchText } from "@/ingestion/adapters/web-crawl/discovery/fetch";
import { extractProductFromHtml } from "@/ingestion/adapters/web-crawl/extract";

import { categorizeFetchFailure, type FetchFailureCategory } from "./retail-discovery/diagnostics";
import type { RetailCandidate, RetailCandidateAvailability } from "./retail-types";

export interface FetchRetailProductParams {
  url: string;
  hostname: string;
  merchantName: string;
  budget: FetchBudget;
  timeoutMs: number;
  maxRedirects: number;
  maxResponseBytes: number;
}

export type FetchRetailProductResult =
  | { ok: true; candidate: RetailCandidate }
  | { ok: false; reason: "fetch_failed" | "not_a_product" | "no_price"; /** Safe categorical cause (fetch_http_403, fetch_timeout, ...). */ failure?: FetchFailureCategory };

function toAvailability(raw: string): RetailCandidateAvailability {
  return raw === "in_stock" || raw === "out_of_stock" ? raw : "unknown";
}

/** Never throws — every failure resolves to a typed `{ok:false}`, matching every other module in this feature's fail-open convention. */
export async function fetchAndExtractRetailProduct(params: FetchRetailProductParams): Promise<FetchRetailProductResult> {
  const fetched = await safeFetchText({
    url: params.url,
    scopeHostname: params.hostname,
    acceptedContentTypes: ["text/html", "application/xhtml+xml"],
    budget: params.budget,
    timeoutMs: params.timeoutMs,
    maxRedirects: params.maxRedirects,
    maxResponseBytes: params.maxResponseBytes,
    operation: "market_benchmark",
  });

  if (!fetched.ok) {
    return { ok: false, reason: "fetch_failed", failure: categorizeFetchFailure(fetched.reason, fetched.httpStatus) };
  }

  const extraction = extractProductFromHtml(fetched.text, fetched.url, { hostname: params.hostname, externalMerchantId: params.hostname });

  if (extraction.confirmation.outcome === "not_product") {
    return { ok: false, reason: "not_a_product", failure: "fetch_parse_failure" };
  }

  if (extraction.price.status !== "observable" || extraction.price.currentPrice === null) {
    return { ok: false, reason: "no_price" };
  }

  return {
    ok: true,
    candidate: {
      merchant: params.merchantName,
      title: extraction.item.title,
      url: extraction.item.productUrl,
      currentPrice: extraction.price.currentPrice,
      currency: extraction.price.currency,
      availability: toAvailability(extraction.item.availability),
      capturedAt: new Date().toISOString(),
      // outcome is never "not_product" here — that case already returned above.
      pageConfirmation: extraction.confirmation.outcome as "confirmed_product" | "probable_product",
    },
  };
}
