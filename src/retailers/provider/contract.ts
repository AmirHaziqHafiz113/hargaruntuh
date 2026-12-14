/**
 * The retailer provider contract. It fits the EXISTING ingestion architecture: `normalize` produces the engine's own
 * NormalizedListing, so everything after it (canonical identity, listing persistence, price history, Stage 11 evidence,
 * deals) is the generic pipeline — a provider only knows how to FIND and READ one retailer.
 *
 * A provider declares what it can do (`capabilities`); callers must check before calling an optional method. No method
 * here performs a request unless it is called — and every call goes through runProviderOperation (execution.ts), which
 * enforces the retailer's budget policy and isolates failures.
 */

import type { NormalizedListing } from "@/ingestion/types";

import type { DiscoveredCandidate, DiscoveryRequest, ProviderBudget, ProviderResult, RetailerCapability, RetailerDefinition } from "../types";

export interface ProductRef {
  url: string;
  externalProductId?: string | null;
}

export interface RetailerProvider {
  readonly retailerId: string;
  readonly capabilities: ReadonlySet<RetailerCapability>;
  /** Find candidate product pages. Optional: only providers declaring DISCOVERY_SEARCH / CATEGORY_BROWSE implement it. */
  discover?(request: DiscoveryRequest, budget: ProviderBudget): Promise<ProviderResult<DiscoveredCandidate[]>>;
  /** Read ONE product page/record. Optional: only providers declaring PRODUCT_DETAIL implement it. */
  fetchProduct?(ref: ProductRef, budget: ProviderBudget): Promise<ProviderResult<unknown>>;
  /** Translate a raw product (from fetchProduct or an external pipeline) into the engine's NormalizedListing. Throws on unusable input. */
  normalize(raw: unknown): NormalizedListing | Promise<NormalizedListing>;
  /** Retailer-specific affiliate URL for a listing, when the retailer has an affiliate strategy. Null = not monetizable by us. */
  buildAffiliateUrl?(listing: Pick<NormalizedListing, "productUrl" | "externalProductId">): string | null;
}

export function capabilitySet(def: Pick<RetailerDefinition, "capabilities">): ReadonlySet<RetailerCapability> {
  return new Set(def.capabilities);
}

export const newBudget = (requests: number): ProviderBudget => ({ remaining: Math.max(0, requests), spent: 0 });

/** Spends `n` requests if available. Returns false (and spends nothing) when the budget cannot afford them. */
export function spendBudget(budget: ProviderBudget, n: number): boolean {
  if (budget.remaining < n) return false;

  budget.remaining -= n;
  budget.spent += n;

  return true;
}

export function emptyResult<T>(outcome: ProviderResult<T>["outcome"], detail: string | null = null): ProviderResult<T> {
  return { outcome, data: null, requestsUsed: 0, detail };
}
