/**
 * Public deal reads for the homepage and the /deals browse page.
 *
 * Uses the browser/public-safe `supabase` client (the publishable key), never
 * `supabaseAdmin` — every query here is constrained by the same Row Level
 * Security a visitor's own browser would be subject to. The `deals` table's
 * public SELECT policy already restricts rows to
 * `status = 'active' AND starts_at <= now() AND (expires_at IS NULL OR expires_at > now())`
 * (see supabase/migrations/0002_platform_foundation.sql); the explicit
 * `.eq("status", "active")` below is not there to work around RLS, it is
 * there so the query reads correctly on its own, without relying on a
 * visitor mentally knowing what the policy enforces.
 *
 * The `starts_at`/`expires_at` half of that predicate is deliberately left to
 * RLS alone rather than duplicated here — one enforcement point for the time
 * window, so this file cannot drift out of sync with the policy that already
 * governs it.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and returns `{ status: "error" }` instead —
 * see PublicDealsResult / PublicDealsPageResult. A caller can therefore
 * always trust the result without its own try/catch.
 */

import { dedupeImageUrls } from "@/lib/products/selection";
import { supabase } from "@/lib/supabase";

import type {
  CategoryDealCounts,
  HomepageDeal,
  PublicCategoryDealCountsResult,
  PublicDealFilters,
  PublicDealsPageResult,
  PublicDealsResult,
} from "./types";

/** Deals per page on /deals. Exported so the page's own "Showing X–Y of Z" math can't drift from what was actually queried. */
export const DEALS_PAGE_SIZE = 24;

/**
 * The chain a deal card needs: deal -> listing -> marketplace / merchant ->
 * product -> category. `!inner` on listing/marketplace/product means a deal
 * whose chain is broken (should not happen given the FKs, but this is a
 * public-facing query) is excluded by the join itself rather than reaching
 * the mapper as a partial row.
 *
 * `category` is LEFT (not inner) by default because `products.category_id`
 * is nullable — a deal with no category must still appear in an unfiltered
 * browse. It only becomes `!inner` when a category filter is actually being
 * applied (see getPublicDealsPage), because filtering PostgREST embeds a
 * relation without an inner join doesn't restrict the parent rows: PostgREST
 * pushes the condition into the join's ON clause instead of the WHERE
 * clause, so non-matching rows come back with a null embed rather than being
 * excluded. Verified directly against this project's own data before relying
 * on it: with a plain (non-inner) categories embed, filtering
 * `listing.product.category.slug=eq.gaming` still returned all 5 active
 * deals — 4 of them with `category: null` — instead of just the 1 match.
 */
function buildDealSelect(filterByCategory: boolean): string {
  const categoryRelation = filterByCategory
    ? "category:categories!inner ( name, slug )"
    : "category:categories ( name, slug )";

  return `
    id,
    score,
    reference_price,
    savings_amount,
    discount_percent,
    detected_at,
    is_featured,
    listing:listings!inner (
      id,
      title,
      image_url,
      current_price,
      marketplace:marketplaces!inner ( name, slug ),
      merchant:merchants ( name ),
      product:products!inner (
        id,
        name,
        slug,
        image_url,
        ${categoryRelation}
      )
    )
  `;
}

interface RawDealRow {
  id: string;
  score: number | string;
  reference_price: number | string | null;
  savings_amount: number | string | null;
  discount_percent: number | string | null;
  detected_at: string;
  is_featured: boolean;
  listing: {
    id: string;
    title: string;
    image_url: string | null;
    current_price: number | string;
    marketplace: { name: string; slug: string } | null;
    merchant: { name: string } | null;
    product: {
      id: string;
      name: string;
      slug: string | null;
      image_url: string | null;
      category: { name: string; slug: string } | null;
    } | null;
  } | null;
}

function toNumber(value: unknown): number {
  return Number(value);
}

/**
 * Maps one raw row to the view model, or null when the chain didn't resolve
 * as expected. `!inner` above should make that impossible, but this is public
 * traffic — skip the row rather than crash the section on a shape surprise.
 */
function mapRow(row: RawDealRow): HomepageDeal | null {
  const listing = row.listing;

  if (!listing || !listing.marketplace || !listing.product) {
    return null;
  }

  return {
    dealId: row.id,
    listingId: listing.id,
    productId: listing.product.id,
    title: listing.title,
    productSlug: listing.product.slug,
    currentPrice: toNumber(listing.current_price),
    // Defensive fallbacks only: the deal engine always populates these
    // together for a qualifying deal (src/deals/repository.ts), so null here
    // would mean a row written outside that path.
    referencePrice: toNumber(row.reference_price ?? listing.current_price),
    savingsAmount: toNumber(row.savings_amount ?? 0),
    discountPercent: toNumber(row.discount_percent ?? 0),
    score: toNumber(row.score),
    // Ordered, deduplicated candidate list — canonical product image first,
    // then this deal's own listing image — same priority and the same
    // shared dedupe helper as selectProductImageCandidates
    // (src/lib/products/selection.ts), kept consistent across every public
    // surface. Only two tiers available here (one listing per deal row); a
    // deal's OTHER listings aren't fetched by this query.
    imageUrls: dedupeImageUrls([listing.product.image_url, listing.image_url]),
    marketplaceName: listing.marketplace.name,
    marketplaceSlug: listing.marketplace.slug,
    merchantName: listing.merchant?.name ?? null,
    categoryName: listing.product.category?.name ?? null,
    categorySlug: listing.product.category?.slug ?? null,
    detectedAt: row.detected_at,
    isFeatured: row.is_featured,
  };
}

function mapRows(data: unknown): HomepageDeal[] {
  const rows = (data ?? []) as unknown as RawDealRow[];

  return rows.map(mapRow).filter((deal): deal is HomepageDeal => deal !== null);
}

interface DealOrder {
  column: "score" | "discount_percent" | "detected_at" | "current_price";
  ascending: boolean;
}

/**
 * Homepage Trending window (UX pass, section 3): "no older than 4 days".
 * `detected_at` (see getTrendingDeals's own doc for why this exact column,
 * not `last_evaluated_at`/`updated_at`) is set ONCE, at the moment a deal
 * row is first created (src/deals/repository.ts's upsertQualifyingDeal —
 * an UPDATE to an already-existing deal never touches it), so it faithfully
 * represents "when this deal became a qualifying deal" and is never bumped
 * by a later recheck that merely re-confirms an already-active deal is
 * still active. Exactly 4 days old is still ELIGIBLE ("no older than 4
 * days" — inclusive), so the comparison is `detected_at >= cutoff`, not `>`.
 */
export const TRENDING_MAX_AGE_MS = 4 * 24 * 60 * 60 * 1000;

/** Pure — the ISO instant `TRENDING_MAX_AGE_MS` before `now`. Exported so the exact 4-day-boundary comparison is independently unit-testable without a live clock or a database. */
export function trendingCutoffIso(now: Date): string {
  return new Date(now.getTime() - TRENDING_MAX_AGE_MS).toISOString();
}

/**
 * `minDetectedAtIso`, when given, restricts to deals whose `detected_at` is
 * on or after that instant — used ONLY by getTrendingDeals (the homepage
 * Trending section and the hero Trending slider, UX pass section 3). Every
 * other caller (getBiggestPriceDrops, getLatestDeals, getPublicDealsPage's
 * own `sort=trending` on /deals) omits it entirely and is completely
 * unaffected — an active deal older than 4 days still appears everywhere
 * else it always did (/deals, product pages, search, category pages,
 * marketplace pages); it simply stops occupying the homepage's own
 * Trending areas.
 */
async function fetchPublicDeals(
  order: DealOrder,
  limit: number,
  minDetectedAtIso?: string
): Promise<PublicDealsResult> {
  try {
    let query = supabase
      .from("deals")
      .select(buildDealSelect(false))
      .eq("status", "active")
      // Admin product lifecycle (Hide/Archive) — a hidden/archived product's
      // deal must never appear on any public surface, even if its own deal
      // row is otherwise "active". `product:products!inner` above makes this
      // a real row filter, not just a narrowed embed.
      .eq("listing.product.status", "active");

    if (minDetectedAtIso !== undefined) {
      query = query.gte("detected_at", minDetectedAtIso);
    }

    const { data, error } = await query.order(order.column, { ascending: order.ascending }).limit(limit);

    if (error) {
      // Safe server-side diagnostic only — never reaches the response.
      console.error("[public-deals] query failed:", error.message);

      return { status: "error" };
    }

    return { status: "ok", deals: mapRows(data) };
  } catch (error) {
    console.error("[public-deals] query threw:", error);

    return { status: "error" };
  }
}

/**
 * Active deals ordered by deal score, highest first — restricted to deals
 * whose `detected_at` is no older than 4 days (UX pass, section 3: this is
 * the homepage Trending section AND the hero Trending slider's own data
 * source; the existing score-based ranking still applies WITHIN that
 * eligible pool, never re-ordered by recency instead of score). `now` is
 * injectable for deterministic boundary testing; production always uses
 * the real current time.
 */
export function getTrendingDeals(limit = 6, now: Date = new Date()): Promise<PublicDealsResult> {
  return fetchPublicDeals({ column: "score", ascending: false }, limit, trendingCutoffIso(now));
}

/** Active deals ordered by discount depth, biggest first. No age restriction — Price Drops is unaffected by the Trending 4-day rule. */
export function getBiggestPriceDrops(limit = 6): Promise<PublicDealsResult> {
  return fetchPublicDeals({ column: "discount_percent", ascending: false }, limit);
}

/** Active deals ordered by when they were detected, newest first. No age restriction — Latest is unaffected by the Trending 4-day rule (and would be redundant with one: it already surfaces the newest deals by definition). */
export function getLatestDeals(limit = 8): Promise<PublicDealsResult> {
  return fetchPublicDeals({ column: "detected_at", ascending: false }, limit);
}

interface CategoryCountRow {
  listing: {
    product: {
      category: { slug: string } | null;
    } | null;
  } | null;
}

/**
 * Active-deal counts per category, for the homepage's category cards.
 *
 * PostgREST has no grouped-count endpoint reachable from a public,
 * schema-unchanged client, so this fetches only the one field that matters —
 * each active deal's category slug — via `!inner` joins (a deal whose chain
 * doesn't resolve to a category is excluded rather than counted as `null`),
 * and aggregates in application code. One request total, not one per
 * category.
 */
export async function getActiveDealCountsByCategory(): Promise<PublicCategoryDealCountsResult> {
  try {
    const { data, error } = await supabase
      .from("deals")
      .select(
        "listing:listings!inner ( product:products!inner ( category:categories!inner ( slug ) ) )"
      )
      .eq("status", "active")
      // Admin product lifecycle (Hide/Archive) — never count a hidden/archived product's deal.
      .eq("listing.product.status", "active");

    if (error) {
      console.error("[public-deals] category count query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as CategoryCountRow[];
    const counts: CategoryDealCounts = {};

    for (const row of rows) {
      const slug = row.listing?.product?.category?.slug;

      if (!slug) {
        continue;
      }

      counts[slug] = (counts[slug] ?? 0) + 1;
    }

    return { status: "ok", counts };
  } catch (error) {
    console.error("[public-deals] category count query threw:", error);

    return { status: "error" };
  }
}

/**
 * Sort key for the /deals browse page, in terms of columns PostgREST can
 * actually order the TOP-LEVEL `deals` rows by.
 *
 * "lowest-price"/"highest-price" order by `deals.current_price`, NOT the
 * nested `listing.current_price` shown on the card. This looks like it should
 * be orderable the same way filters work on a nested column, but it isn't:
 * verified directly against this project's data that `.order()` on an
 * embedded resource (PostgREST's `referencedTable` option, which becomes a
 * `<relation>.order=` query param) reorders rows WITHIN that relation, not
 * the parent `deals` rows — a request ordered "ascending" and one ordered
 * "descending" on `listing.current_price` came back in the identical,
 * unordered sequence both times.
 *
 * `deals.current_price` is a plain top-level column that sorts correctly, and
 * it isn't a stale, unrelated number: it is the same current price the deal
 * engine stamps onto a deal every time it evaluates a listing
 * (src/deals/evaluate.ts), so it is kept in sync with `listings.current_price`
 * on every evaluation pass — confirmed to currently match exactly for all 5
 * live deals. It can only diverge in the narrow window between a price
 * ingest and the next evaluation run, which is an acceptable trade for a
 * sort KEY (the card still always DISPLAYS the canonical
 * `listings.current_price`, per HomepageDeal's own contract).
 */
const SORT_COLUMNS: Record<PublicDealFilters["sort"], DealOrder> = {
  trending: { column: "score", ascending: false },
  "price-drop": { column: "discount_percent", ascending: false },
  "lowest-price": { column: "current_price", ascending: true },
  "highest-price": { column: "current_price", ascending: false },
  newest: { column: "detected_at", ascending: false },
};

/**
 * Active deals, filtered/sorted/paginated for the /deals browse page.
 *
 * Two round trips, both against the SAME filter conditions: a `head: true,
 * count: 'exact'` request to learn the true total before any range is
 * computed, then the actual page of rows using a range guaranteed to be in
 * bounds. This is deliberate, not incidental — PostgREST returns HTTP 416
 * ("Requested range not satisfiable") for a `Range` whose offset is beyond
 * the row count, confirmed directly: requesting rows 24–47 against 5 total
 * rows failed with exactly that error. Computing the total first and
 * clamping the requested page to it (see PublicDealFilters.page) is what
 * lets `?page=99` degrade to the last real page instead of erroring.
 */
export async function getPublicDealsPage(
  filters: PublicDealFilters
): Promise<PublicDealsPageResult> {
  const filterByCategory = filters.categorySlug !== undefined;
  const select = buildDealSelect(filterByCategory);

  try {
    let countQuery = supabase
      .from("deals")
      .select(select, { count: "exact", head: true })
      .eq("status", "active")
      // Admin product lifecycle (Hide/Archive) — never counted/shown publicly.
      .eq("listing.product.status", "active");

    if (filters.marketplaceSlug !== undefined) {
      countQuery = countQuery.eq("listing.marketplace.slug", filters.marketplaceSlug);
    }
    if (filters.categorySlug !== undefined) {
      countQuery = countQuery.eq(
        "listing.product.category.slug",
        filters.categorySlug
      );
    }
    if (filters.minDiscount !== undefined) {
      countQuery = countQuery.gte("discount_percent", filters.minDiscount);
    }
    if (filters.minPrice !== undefined) {
      countQuery = countQuery.gte("current_price", filters.minPrice);
    }
    if (filters.maxPrice !== undefined) {
      countQuery = countQuery.lte("current_price", filters.maxPrice);
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[public-deals] count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / DEALS_PAGE_SIZE));
    // Never negative, never beyond the last real page — the two guards this
    // whole two-step design exists to make simple.
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * DEALS_PAGE_SIZE;
    const to = from + DEALS_PAGE_SIZE - 1;

    let dataQuery = supabase
      .from("deals")
      .select(select)
      .eq("status", "active")
      .eq("listing.product.status", "active");

    if (filters.marketplaceSlug !== undefined) {
      dataQuery = dataQuery.eq("listing.marketplace.slug", filters.marketplaceSlug);
    }
    if (filters.categorySlug !== undefined) {
      dataQuery = dataQuery.eq(
        "listing.product.category.slug",
        filters.categorySlug
      );
    }
    if (filters.minDiscount !== undefined) {
      dataQuery = dataQuery.gte("discount_percent", filters.minDiscount);
    }
    if (filters.minPrice !== undefined) {
      dataQuery = dataQuery.gte("current_price", filters.minPrice);
    }
    if (filters.maxPrice !== undefined) {
      dataQuery = dataQuery.lte("current_price", filters.maxPrice);
    }

    const order = SORT_COLUMNS[filters.sort];
    // `id` as a secondary key gives every sort a total, deterministic order —
    // required for stable pagination whenever two deals tie on the primary
    // column (e.g. two deals sharing the same current_price).
    dataQuery = dataQuery
      .order(order.column, { ascending: order.ascending })
      .order("id", { ascending: true })
      .range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[public-deals] page query failed:", error.message);

      return { status: "error" };
    }

    return {
      status: "ok",
      deals: mapRows(data),
      page,
      pageSize: DEALS_PAGE_SIZE,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[public-deals] page query threw:", error);

    return { status: "error" };
  }
}
