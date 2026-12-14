/**
 * Read side of the engine: assembles MarketingDealFacts and the posting history from stored rows. Read-only — no
 * writes, no external call. Costs a fixed, small number of metered requests regardless of how many deals are loaded:
 *   deals(+listing/product/merchant/category)  1
 *   affiliate_clicks (30d, by product)         1
 *   social_posts history (14d)                 1
 */

import "server-only";

import { readSnapshot } from "@/intelligence/snapshot";
import { supabaseAdmin } from "@/lib/supabase-admin";

import type { MarketingDealFacts, MarketingIntelligence, PriorPost, StockState } from "./types";

type Row = Record<string, unknown>;

const HISTORY_DAYS = 14;
const CLICK_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

export function stockFrom(raw: unknown): StockState {
  const value = typeof raw === "string" ? raw.toLowerCase() : "";

  if (value === "") return "unknown";
  if (value.includes("out")) return "out_of_stock";
  if (value.includes("low") || value.includes("limited")) return "low_stock";
  if (value.includes("in_stock") || value.includes("in stock") || value === "available") return "in_stock";

  return "unknown";
}

function toIntelligence(reason: unknown): MarketingIntelligence | null {
  const snapshot = readSnapshot(reason);

  if (!snapshot) return null;

  return {
    computedAt: snapshot.computedAt,
    referenceSource: snapshot.referenceSource,
    referencePrice: snapshot.referencePrice,
    confidence: snapshot.confidence,
    dealConfidence: snapshot.dealConfidence,
    safeForAutomatedActivation: snapshot.safeForAutomatedActivation,
    unsafeReasons: snapshot.unsafeReasons,
    historicalPosition: snapshot.historicalPosition,
    marketPosition: snapshot.marketPosition,
    marketMedian: snapshot.marketMedian,
    marketRetailerCount: snapshot.marketRetailerCount,
    marketObservationCount: snapshot.marketObservationCount,
    historyQuality: snapshot.history?.quality ?? null,
    historyDistinctDays: snapshot.history?.distinctDays ?? 0,
  };
}

const num = (value: unknown): number => Number(value);
const nullableNum = (value: unknown): number | null => (value === null || value === undefined || !Number.isFinite(Number(value)) ? null : Number(value));

/** Pure row -> facts mapping (exported for tests). */
export function dealRowToFacts(row: Row, clicks: Map<string, number>): MarketingDealFacts | null {
  const listing = row.listing as Row | null;
  const product = listing?.product as Row | null | undefined;

  if (!listing || !product) return null;

  const merchant = (listing.merchant as { name?: string } | null)?.name ?? null;
  const marketplace = (listing.marketplace as { name?: string } | null)?.name ?? "Cheapskit";
  const category = (product.category as { name?: string } | null)?.name ?? null;

  return {
    dealId: String(row.id),
    listingId: String(listing.id),
    productId: String(product.id),
    productName: String(product.name),
    brand: typeof product.brand === "string" && product.brand.trim() !== "" ? product.brand : null,
    category,
    merchant,
    marketplaceName: marketplace,
    productSlug: typeof product.slug === "string" ? product.slug : null,
    dealStatus: String(row.status),
    managementSource: row.management_source === "manual" ? "manual" : "automated",
    startsAt: String(row.starts_at),
    expiresAt: typeof row.expires_at === "string" ? row.expires_at : null,
    dealCreatedAt: String(row.created_at),
    dealScore: num(row.score),
    currentPrice: num(row.current_price),
    referencePrice: nullableNum(row.reference_price),
    stock: stockFrom(listing.stock_status),
    listingLastSeenAt: typeof listing.last_seen_at === "string" ? listing.last_seen_at : null,
    hasImage: Boolean((typeof product.image_url === "string" && product.image_url) || (typeof listing.image_url === "string" && listing.image_url)),
    hasDestination: Boolean(listing.affiliate_url || listing.product_url),
    clicks30d: clicks.get(String(product.id)) ?? null,
    intelligence: toIntelligence(row.reason),
  };
}

export async function loadActiveDealFacts(limit: number, now: Date): Promise<MarketingDealFacts[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select(
        `id, status, management_source, score, current_price, reference_price, starts_at, expires_at, created_at, reason,
         listing:listings!inner ( id, stock_status, last_seen_at, image_url, affiliate_url, product_url,
           marketplace:marketplaces!inner ( name ), merchant:merchants ( name ),
           product:products!inner ( id, name, slug, brand, image_url, category:categories ( name ) ) )`
      )
      .eq("status", "active")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (error) return null;

    const rows = (data ?? []) as unknown as Row[];
    const productIds = [...new Set(rows.map((row) => ((row.listing as Row | null)?.product as Row | null)?.id).filter((id): id is string => typeof id === "string"))];
    const clicks = new Map<string, number>();

    if (productIds.length > 0) {
      const since = new Date(now.getTime() - CLICK_WINDOW_DAYS * DAY_MS).toISOString();
      const { data: clickRows, error: clickError } = await supabaseAdmin.from("affiliate_clicks").select("product_id").in("product_id", productIds).gte("clicked_at", since).limit(3000);

      if (!clickError) {
        for (const click of (clickRows ?? []) as Row[]) {
          if (typeof click.product_id === "string") clicks.set(click.product_id, (clicks.get(click.product_id) ?? 0) + 1);
        }
      }
    }

    return rows.map((row) => dealRowToFacts(row, clicks)).filter((facts): facts is MarketingDealFacts => facts !== null);
  } catch {
    return null;
  }
}

const HISTORY_SELECT = `deal_id, product_id, platform, status, created_at, published_at, scheduled_at, source_current_price,
         deal:deals ( listing:listings ( merchant:merchants ( name ), marketplace:marketplaces ( name ), product:products ( category:categories ( name ) ) ) )`;

/** Recent social_posts across all sources (manual posts expose a product too), mapped to fatigue-policy input. */
export async function loadPostingHistory(now: Date): Promise<PriorPost[] | null> {
  try {
    const since = new Date(now.getTime() - HISTORY_DAYS * DAY_MS).toISOString();
    // Migration 0034 adds `marketing`; until it is applied the plain select is used (suggested slots are then unknown).
    let withMarketing = true;
    let result: { data: unknown; error: unknown } = await supabaseAdmin.from("social_posts").select(`${HISTORY_SELECT}, marketing`).gte("created_at", since).limit(1000);

    if (result.error) {
      withMarketing = false;
      result = await supabaseAdmin.from("social_posts").select(HISTORY_SELECT).gte("created_at", since).limit(1000);
    }

    if (result.error) return null;

    return ((result.data ?? []) as unknown as Row[]).map((row) => {
      const listing = (row.deal as Row | null)?.listing as Row | null | undefined;
      const merchant = (listing?.merchant as { name?: string } | null)?.name ?? (listing?.marketplace as { name?: string } | null)?.name ?? null;
      const category = ((listing?.product as Row | null | undefined)?.category as { name?: string } | null)?.name ?? null;
      const marketing = withMarketing ? (row.marketing as { suggestedAt?: unknown } | null) : null;

      return {
        dealId: typeof row.deal_id === "string" ? row.deal_id : null,
        productId: typeof row.product_id === "string" ? row.product_id : null,
        merchant,
        category,
        platform: String(row.platform),
        status: String(row.status),
        at: String(row.published_at ?? row.created_at),
        priceAtPost: nullableNum(row.source_current_price),
        scheduledAt: typeof row.scheduled_at === "string" ? row.scheduled_at : null,
        suggestedAt: typeof marketing?.suggestedAt === "string" ? marketing.suggestedAt : null,
      };
    });
  } catch {
    return null;
  }
}

/** ISO times already occupied per platform: published times and scheduled times (both block spacing). */
export function occupiedSlots(history: readonly PriorPost[], platform: string, now: Date): string[] {
  const out: string[] = [];

  for (const post of history) {
    if (post.platform !== platform || !["scheduled", "approved", "pending_review", "published", "publishing"].includes(post.status)) continue;
    if (post.scheduledAt) out.push(post.scheduledAt);
    if (post.suggestedAt && post.status !== "published") out.push(post.suggestedAt);
    if (post.status === "published") out.push(post.at);
  }

  return out.filter((iso) => Date.parse(iso) > now.getTime() - 6 * 3_600_000);
}
