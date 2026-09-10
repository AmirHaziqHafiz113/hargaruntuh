/**
 * Safe cleanup utility for dummy/demo/test PRODUCTS — the local fixture feed
 * (src/ingestion/fixtures/local-fixture.ts) and the self-cleaning dev
 * smoke-test route (src/app/api/dev/test-ingestion/route.ts) both write real
 * rows into `products`/`listings`/`price_history` when run in development;
 * this scans for rows that are POSITIVELY, deterministically identifiable as
 * one of those two sources — never a guess from a product's name/price/
 * category — and (in apply mode) archives them via the exact same
 * `products.status = 'archived'` transition the existing admin Archive
 * action already uses (product-lifecycle-actions.ts's `changeProductStatus`)
 * — same allowed-from states (`active`/`hidden`), same optimistic
 * `.eq("status", currentStatus)` guard, same "never touches listings/deals/
 * price_history" guarantee. No new archive semantics are invented here.
 *
 * Identification is ONLY ever positive-match, never heuristic:
 *
 *   1. Fixture rows (local-fixture.ts): every fixture listing's
 *      `external_product_id` is deliberately prefixed `fixture-` (see that
 *      file's own doc comment — "so fixture rows are obvious in the
 *      database"), and every fixture URL lives under
 *      `https://example.com/fixture/`. A product only counts as a fixture
 *      product when it has at least one listing AND every single one of its
 *      listings matches this signature — a product with even one listing
 *      that does NOT match is left alone entirely, so a real product can
 *      never be misidentified just because it happens to share an unrelated
 *      trait with fixture data.
 *
 *   2. The dev-test-ingestion leftover (test-ingestion/route.ts): that route
 *      self-cleans in a `finally` block, but a genuinely failed cleanup
 *      could leave its exact, hardcoded product behind — matched only by
 *      its exact slug ("cheapskit-dev-test-product") or exact name
 *      ("Cheapskit Development Test Product"), both hardcoded constants in
 *      that route, never a substring/fuzzy match.
 *
 * Both dev routes are already gated `NODE_ENV !== "development" -> 404`
 * (see dummy-product-cleanup-guards.test.ts), and the fixture source is
 * registered `developmentOnly: true, schedulingAllowed: false` in
 * src/ingestion/registry.ts — so this utility is a cleanup for whatever
 * already exists (e.g. from local development against a shared Supabase
 * project), not a workaround for a live leak.
 *
 * Only ever scans products currently `active`/`hidden` — an already-archived
 * product is never re-examined or re-touched, matching Archive's own
 * allowed-from states.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

/** Bounded per invocation, same rationale as CATEGORY_BACKFILL_SCAN_LIMIT (category-backfill.ts) — a one-off cleanup utility, not a background job. */
export const DUMMY_PRODUCT_SCAN_LIMIT = 2000;

const FIXTURE_EXTERNAL_ID_PREFIX = "fixture-";
const FIXTURE_PRODUCT_URL_PREFIX = "https://example.com/fixture/";

/** Hardcoded constants from src/app/api/dev/test-ingestion/route.ts — deliberately duplicated here (not imported) since that route file is dev/request-only and this module must stay importable from server actions with no route-handler baggage. */
const DEV_TEST_PRODUCT_SLUG = "cheapskit-dev-test-product";
const DEV_TEST_PRODUCT_NAME = "Cheapskit Development Test Product";

export type DummyProductReason = "fixture_listing_data" | "dev_test_ingestion_leftover";

export const DUMMY_PRODUCT_REASON_LABELS: Record<DummyProductReason, string> = {
  fixture_listing_data: "Local fixture data (src/ingestion/fixtures)",
  dev_test_ingestion_leftover: "Dev test-ingestion leftover (/api/dev/test-ingestion)",
};

export interface DummyProductCandidate {
  productId: string;
  productName: string;
  productSlug: string | null;
  reasons: DummyProductReason[];
  /** Which of the product's own listings' external_product_id values matched the fixture signature — diagnostics only, shown in the admin preview. */
  matchedListingExternalIds: string[];
}

export interface DummyProductCleanupResult {
  dryRun: boolean;
  /** How many active/hidden products were examined this run (bounded by DUMMY_PRODUCT_SCAN_LIMIT). */
  scanned: number;
  candidates: DummyProductCandidate[];
  /** Only non-zero when dryRun is false — how many products were actually archived. */
  applied: number;
  /** Candidates whose guarded update matched zero rows (e.g. the product's status already changed between scan and write) — never counted as applied. */
  skipped: number;
}

interface RawListingRow {
  external_product_id: string;
  product_url: string;
}

interface RawProductRow {
  id: string;
  name: string;
  slug: string | null;
  listings: RawListingRow[] | null;
}

function isFixtureListing(listing: RawListingRow): boolean {
  return listing.external_product_id.startsWith(FIXTURE_EXTERNAL_ID_PREFIX) || listing.product_url.startsWith(FIXTURE_PRODUCT_URL_PREFIX);
}

function classifyProduct(row: RawProductRow): DummyProductCandidate | null {
  const listings = row.listings ?? [];
  const reasons: DummyProductReason[] = [];
  const matchedListingExternalIds: string[] = [];

  // Every listing on the product must match — a product with even one
  // non-fixture listing is real and must never be archived by this path.
  if (listings.length > 0 && listings.every(isFixtureListing)) {
    reasons.push("fixture_listing_data");
    matchedListingExternalIds.push(...listings.map((listing) => listing.external_product_id));
  }

  if (row.slug === DEV_TEST_PRODUCT_SLUG || row.name === DEV_TEST_PRODUCT_NAME) {
    reasons.push("dev_test_ingestion_leftover");
  }

  if (reasons.length === 0) {
    return null;
  }

  return {
    productId: row.id,
    productName: row.name,
    productSlug: row.slug,
    reasons,
    matchedListingExternalIds,
  };
}

/**
 * Scans every `active`/`hidden` product and returns every one positively
 * identifiable as dummy/fixture/dev-test data. Pure read — never writes
 * anything, safe to call as often as needed.
 */
export async function identifyDummyProducts(): Promise<{ scanned: number; candidates: DummyProductCandidate[] }> {
  const { data, error } = await supabaseAdmin
    .from("products")
    .select("id, name, slug, listings ( external_product_id, product_url )")
    .in("status", ["active", "hidden"])
    .limit(DUMMY_PRODUCT_SCAN_LIMIT);

  if (error) {
    throw new Error(`dummy product scan failed: ${error.message}`);
  }

  const rows = (data ?? []) as unknown as RawProductRow[];
  const candidates = rows.map(classifyProduct).filter((candidate): candidate is DummyProductCandidate => candidate !== null);

  return { scanned: rows.length, candidates };
}

/**
 * Dry-runs (default) or applies the dummy-product cleanup.
 *
 * Apply archives ONLY the exact candidate product ids this run's own scan
 * just identified — never a caller-supplied id list, never a broader
 * "archive everything matching a pattern" write. Each archive re-applies the
 * `status IN ('active','hidden')` guard on the UPDATE itself (not just the
 * earlier SELECT), exactly like changeProductStatus's own
 * `.eq("status", currentStatus)` pattern — closes the window where a
 * product's status changed between scan and write; that update then simply
 * matches zero rows (counted as `skipped`) rather than overwriting anything.
 * Never touches `listings`, `deals`, `price_history`, `affiliate_clicks`, or
 * any social-history table — only `products.status` moves.
 */
export async function runDummyProductCleanup(options: { dryRun: boolean }): Promise<DummyProductCleanupResult> {
  const { scanned, candidates } = await identifyDummyProducts();

  if (options.dryRun) {
    return { dryRun: true, scanned, candidates, applied: 0, skipped: 0 };
  }

  let applied = 0;
  let skipped = 0;

  for (const candidate of candidates) {
    const { data, error } = await supabaseAdmin
      .from("products")
      .update({ status: "archived" })
      .eq("id", candidate.productId)
      .in("status", ["active", "hidden"])
      .select("id");

    if (error) {
      throw new Error(`dummy product archive failed for product ${candidate.productId}: ${error.message}`);
    }

    if ((data ?? []).length > 0) {
      applied += 1;
    } else {
      skipped += 1;
    }
  }

  return { dryRun: false, scanned, candidates, applied, skipped };
}
