/**
 * Pure shaping helpers for the product portion of /sitemap.xml
 * (src/app/sitemap.ts). No database — public-product.ts owns the actual
 * Supabase query (restricted to products with a non-null slug and at least
 * one active listing) and calls into this module only to compute each
 * entry's `lastModified` from real, already-fetched timestamps. Never
 * fabricates a timestamp: a product with no candidate timestamps at all is
 * simply dropped rather than backfilled with `new Date()`.
 */

export interface SitemapProductRow {
  slug: string | null;
  createdAt: string;
  /** `updated_at` of every currently ACTIVE listing for this product — see the `listings!inner` + `is_active` filter in public-product.ts. */
  activeListingUpdatedAts: string[];
}

export interface SitemapProductEntry {
  slug: string;
  lastModified: string;
}

/** The most recent of `createdAt` and every candidate timestamp — real DB values only, never `new Date()`. */
function latestIso(createdAt: string, candidates: readonly string[]): string {
  let latest = createdAt;

  for (const candidate of candidates) {
    if (new Date(candidate).getTime() > new Date(latest).getTime()) {
      latest = candidate;
    }
  }

  return latest;
}

/**
 * Maps raw sitemap candidate rows to sitemap entries.
 *
 * Drops a row with no slug (`products.slug` is nullable — no slug means no
 * public canonical route exists at all, see
 * supabase/migrations/0001_core_schema.sql) or with no active listings at
 * all (nothing current worth indexing on an otherwise-empty product page).
 * Both conditions are also enforced at the query level
 * (public-product.ts's `.not("slug", "is", null)` and `listings!inner`
 * join), so this is a defensive backstop against a row shape that should
 * already be impossible, not the primary enforcement — kept here so the
 * mapping logic itself is provably correct in isolation, independent of the
 * query that feeds it.
 */
export function toSitemapProductEntries(rows: readonly SitemapProductRow[]): SitemapProductEntry[] {
  const entries: SitemapProductEntry[] = [];

  for (const row of rows) {
    if (!row.slug || row.activeListingUpdatedAts.length === 0) {
      continue;
    }

    entries.push({
      slug: row.slug,
      lastModified: latestIso(row.createdAt, row.activeListingUpdatedAts),
    });
  }

  return entries;
}
