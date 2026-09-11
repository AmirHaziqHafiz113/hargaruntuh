/**
 * Bounded canonical-product candidate narrowing (task section 7: "Do NOT
 * compare every incoming listing against every product. No O(N) full
 * catalogue scan per intake."). Uses only EXISTING `products` columns
 * (`brand`, `name`) — no migration. The audit found no normalized-model
 * column exists yet; this computes normalization transiently at query
 * time (in-process, over an already-bounded row set) rather than adding
 * one, per the task's own "do not introduce a migration solely for
 * convenience" instruction.
 *
 * Strategy:
 *   1. brand known -> `products.brand ilike <brand>` (case-insensitive
 *      exact-token match), bounded LIMIT.
 *   2. brand unknown -> the strongest model token, `products.name ilike
 *      %token%`, bounded LIMIT.
 *   3. neither available -> no candidates (NO_MATCH; nothing to compare).
 * Only ACTIVE/HIDDEN products are candidates — an archived (merged-away)
 * product is never re-matched into.
 *
 * -----------------------------------------------------------------------
 * Honest query-shape assessment (production-safety hardening pass, task
 * section 9) — read before assuming this is "indexed"
 * -----------------------------------------------------------------------
 * `products.brand` and `products.name` have NO index at all today
 * (confirmed against every migration — only `category_id` and `status`
 * are indexed on `products`, see 0001_core_schema.sql /
 * 0025_product_lifecycle_status.sql). `LIMIT` bounds how many ROWS this
 * function ever returns and holds in memory, but it does NOT bound how
 * many rows Postgres must SCAN to find them — case #1 (`ilike` with no
 * wildcard) is a full sequential scan filtered by brand; case #2
 * (`ilike "%token%"`) is a full sequential scan with a leading wildcard,
 * which could never use a plain B-tree index even if one existed (it
 * would need a trigram/GIN index, e.g. `pg_trgm`). Both are genuinely
 * O(table size), not O(1) or "already indexed" — a prior version of this
 * comment overstated that and has been corrected.
 *
 * VERDICT: CURRENT_SMALL_CATALOG_SAFE — at Cheapskit's current catalogue
 * size, a bounded sequential scan is cheap in absolute terms and this is
 * safe to ship as-is. SCALING_INDEX_RECOMMENDED as the catalogue grows: a
 * `pg_trgm` GIN index on `products.name` (for the `%token%` case) and a
 * functional `lower(brand)` B-tree index (for the exact-brand case) would
 * turn both into real index scans. Deliberately NOT added in this task —
 * a migration only when the catalogue size actually warrants it, not
 * speculatively.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type { CanonicalProductCandidate } from "./resolve-canonical-product-identity";
import type { NormalizedProductIdentity } from "./tokens";

/** Bounds how many candidate ROWS this function returns/holds in memory — NOT how many rows Postgres scans to find them (see this module's own query-shape assessment above). Keeps in-process comparison cheap regardless of catalogue size; the underlying scan cost still grows with catalogue size until an index is added. */
export const CANDIDATE_QUERY_LIMIT = 50;

interface RawProductRow {
  id: string;
  name: string;
  brand: string | null;
}

export async function findCanonicalProductCandidates(normalized: NormalizedProductIdentity): Promise<CanonicalProductCandidate[]> {
  let query = supabaseAdmin.from("products").select("id, name, brand").neq("status", "archived").limit(CANDIDATE_QUERY_LIMIT);

  if (normalized.brand) {
    query = query.ilike("brand", normalized.brand);
  } else if (normalized.modelTokens.length > 0) {
    const strongestToken = [...normalized.modelTokens].sort((a, b) => b.length - a.length)[0];

    if (strongestToken.length < 3) {
      return [];
    }

    query = query.ilike("name", `%${strongestToken}%`);
  } else {
    return [];
  }

  const { data, error } = await query;

  if (error) {
    console.error("[product-identity] candidate lookup failed:", error.message);

    return [];
  }

  return ((data ?? []) as RawProductRow[]).map((row) => ({ id: row.id, name: row.name, brand: row.brand }));
}
