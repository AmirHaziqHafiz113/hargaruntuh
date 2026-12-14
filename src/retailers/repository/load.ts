/**
 * Read-only, bounded loader for /admin/retailers. Database only — no retailer, Tavily, Apify or AI call. Every query has a
 * hard LIMIT; the listing sample is capped and flagged when truncated. About 5 metered requests per page view; nothing
 * here is reachable from the scheduler.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";
import type { StockState } from "@/marketing/types";

import type { SourceErrorRow, SourceRunRow } from "../health/health";
import type { RetailerListingView } from "../pricing/types";
import { findRetailerByHostname, findRetailerByName } from "../registry";
import type { RetailerReportInput } from "../report";

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;

export const RETAILER_LIMITS = { LISTINGS: 1500, RUNS: 400, ERRORS: 300, SOURCES: 100 } as const;

function stockOf(raw: unknown): StockState {
  const value = typeof raw === "string" ? raw.toLowerCase() : "";

  if (value.includes("out")) return "out_of_stock";
  if (value.includes("low") || value.includes("limited")) return "low_stock";
  if (value.includes("in_stock") || value.includes("in stock") || value === "available") return "in_stock";

  return "unknown";
}

const hostOf = (url: unknown): string | null => {
  try {
    return typeof url === "string" ? new URL(url).hostname : null;
  } catch {
    return null;
  }
};

export async function loadRetailerInput(now: Date): Promise<RetailerReportInput | null> {
  try {
    const warnings: string[] = [];
    const since = new Date(now.getTime() - 30 * DAY_MS).toISOString();

    const [listingResult, sourceResult, runResult] = await Promise.all([
      supabaseAdmin
        .from("listings")
        .select("id, product_id, title, current_price, original_price, stock_status, last_seen_at, is_active, affiliate_url, product_url, marketplace:marketplaces ( name, slug ), merchant:merchants ( name ), product:products ( brand, category:categories ( name ) )")
        .eq("is_active", true)
        .order("last_seen_at", { ascending: false })
        .limit(RETAILER_LIMITS.LISTINGS),
      supabaseAdmin.from("data_sources").select("id, slug, is_active, configuration, marketplace:marketplaces ( name, slug )").limit(RETAILER_LIMITS.SOURCES),
      supabaseAdmin.from("import_runs").select("id, data_source_id, status, started_at, items_received, items_rejected, error_count").gte("started_at", since).order("started_at", { ascending: false }).limit(RETAILER_LIMITS.RUNS),
    ]);

    if (listingResult.error) return null;

    const sourceRetailer = new Map<string, string>();

    if (sourceResult.error) warnings.push("data_sources unavailable — run history cannot be attributed to retailers.");
    else {
      for (const row of (sourceResult.data ?? []) as unknown as Row[]) {
        const configuration = (row.configuration ?? {}) as { hostname?: unknown };
        const marketplace = row.marketplace as { name?: string; slug?: string } | null;
        const retailer = findRetailerByName(String(row.slug)) ?? findRetailerByName(marketplace?.slug) ?? findRetailerByName(marketplace?.name) ?? findRetailerByHostname(typeof configuration.hostname === "string" ? configuration.hostname : null);

        if (retailer) sourceRetailer.set(String(row.id), retailer.id);
      }
    }

    const runs: SourceRunRow[] = [];

    if (runResult.error) warnings.push("import_runs unavailable — retailer health is limited.");
    else {
      for (const row of (runResult.data ?? []) as unknown as Row[]) {
        const retailerId = sourceRetailer.get(String(row.data_source_id));

        if (retailerId) runs.push({ retailerId, status: String(row.status), startedAt: String(row.started_at), itemsReceived: Number(row.items_received ?? 0), itemsRejected: Number(row.items_rejected ?? 0), errorCount: Number(row.error_count ?? 0) });
      }
    }

    // Error rows only for runs that had errors (bounded), mapped back to their retailer.
    const runRetailer = new Map<string, string>();
    const erroredRunIds: string[] = [];

    for (const row of (runResult.data ?? []) as unknown as Row[]) {
      const retailerId = sourceRetailer.get(String(row.data_source_id));

      if (retailerId && Number(row.error_count ?? 0) > 0 && erroredRunIds.length < 100) {
        runRetailer.set(String(row.id), retailerId);
        erroredRunIds.push(String(row.id));
      }
    }

    const errors: SourceErrorRow[] = [];

    if (erroredRunIds.length > 0) {
      const errorResult = await supabaseAdmin.from("import_errors").select("import_run_id, error_code, message").in("import_run_id", erroredRunIds).limit(RETAILER_LIMITS.ERRORS);

      if (errorResult.error) warnings.push("import_errors unavailable — failure categories are limited.");
      else for (const row of (errorResult.data ?? []) as unknown as Row[]) errors.push({ retailerId: runRetailer.get(String(row.import_run_id)) ?? "", code: typeof row.error_code === "string" ? row.error_code : null, message: String(row.message ?? "").slice(0, 200) });
    }

    const listings: RetailerListingView[] = [];
    const categoryOf = new Map<string, string | null>();

    for (const row of (listingResult.data ?? []) as unknown as Row[]) {
      const marketplace = row.marketplace as { name?: string; slug?: string } | null;
      const merchant = row.merchant as { name?: string } | null;
      const product = row.product as { brand?: string | null; category?: { name?: string } | null } | null;
      const retailer = findRetailerByName(marketplace?.slug) ?? findRetailerByName(marketplace?.name) ?? findRetailerByHostname(hostOf(row.product_url));
      const productId = String(row.product_id);

      categoryOf.set(productId, product?.category?.name ?? null);
      listings.push({
        listingId: String(row.id),
        productId,
        retailerId: retailer?.id ?? null,
        retailerName: retailer?.displayName ?? marketplace?.name ?? "Unknown",
        merchantKey: (merchant?.name ?? marketplace?.name ?? "unknown").toLowerCase(),
        kind: retailer?.kind ?? "direct",
        title: String(row.title),
        brand: product?.brand ?? null,
        currentPrice: Number(row.current_price),
        sellerOriginalPrice: row.original_price === null || row.original_price === undefined ? null : Number(row.original_price),
        stock: stockOf(row.stock_status),
        lastSeenAt: typeof row.last_seen_at === "string" ? row.last_seen_at : null,
        isActive: row.is_active !== false,
        affiliateUrlPresent: typeof row.affiliate_url === "string" && row.affiliate_url.trim() !== "",
        url: typeof row.product_url === "string" ? row.product_url : null,
        evidenceEligible: retailer?.evidenceEligible ?? false, // an unregistered source is never independent evidence until it is registered
      });
    }

    return { now, listings, listingsTruncated: listings.length >= RETAILER_LIMITS.LISTINGS, runs, errors, categoryOf, historicalLowByProduct: new Map(), loadWarnings: warnings };
  } catch {
    return null;
  }
}
