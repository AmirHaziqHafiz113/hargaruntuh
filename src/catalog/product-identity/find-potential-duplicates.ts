/**
 * Admin "Potential Duplicates" candidate finder (task Part C section 13).
 * Read-only — never merges anything itself. Uses the SAME deterministic
 * normalization/variant-conflict logic as the live ingestion resolver
 * (tokens.ts / variant-conflict.ts), not a separate ad hoc comparison.
 *
 * Bounded, not O(N^2) over the whole catalogue: products are fetched once
 * (capped) and grouped into brand buckets (or a single "unbranded" bucket,
 * itself capped) before any pairwise comparison — comparisons only ever
 * happen WITHIN a bucket, never across the whole set.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { detectVariantConflict } from "./variant-conflict";
import { modelTokenOverlap, normalizeProductIdentity } from "./tokens";

const PRODUCT_SCAN_LIMIT = 1000;
/** A bucket larger than this is skipped entirely for pairwise comparison — an "unbranded" bucket in particular could otherwise be huge; scoped, documented limitation rather than a slow/expensive scan. */
const MAX_BUCKET_SIZE = 60;
const AMBIGUOUS_MIN_OVERLAP = 0.34;

export interface PotentialDuplicateProductRef {
  id: string;
  name: string;
  brand: string | null;
  listingCount: number;
}

export interface PotentialDuplicatePair {
  productA: PotentialDuplicateProductRef;
  productB: PotentialDuplicateProductRef;
  confidence: "HIGH" | "MEDIUM";
  basis: "brand_model_exact" | "normalized_tokens_overlap";
}

interface RawProductRow {
  id: string;
  name: string;
  brand: string | null;
}

export async function findPotentialDuplicateProducts(): Promise<PotentialDuplicatePair[]> {
  const { data, error } = await supabaseAdmin
    .from("products")
    .select("id, name, brand")
    .neq("status", "archived")
    .limit(PRODUCT_SCAN_LIMIT);

  if (error) {
    console.error("[product-identity] potential-duplicates scan failed:", error.message);

    return [];
  }

  const products = (data ?? []) as RawProductRow[];
  const buckets = new Map<string, RawProductRow[]>();

  for (const product of products) {
    const normalized = normalizeProductIdentity(product.name, product.brand);
    const bucketKey = normalized.brand ?? "__unbranded__";
    const bucket = buckets.get(bucketKey) ?? [];

    bucket.push(product);
    buckets.set(bucketKey, bucket);
  }

  const pairs: PotentialDuplicatePair[] = [];

  for (const bucket of buckets.values()) {
    if (bucket.length < 2 || bucket.length > MAX_BUCKET_SIZE) {
      continue;
    }

    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i];
        const b = bucket[j];
        const normalizedA = normalizeProductIdentity(a.name, a.brand);
        const normalizedB = normalizeProductIdentity(b.name, b.brand);

        if (detectVariantConflict(normalizedA, normalizedB).conflict) {
          continue;
        }

        if (normalizedA.normalizedModel.length > 0 && normalizedA.normalizedModel === normalizedB.normalizedModel) {
          pairs.push({ productA: toRef(a), productB: toRef(b), confidence: "HIGH", basis: "brand_model_exact" });
          continue;
        }

        const overlap = modelTokenOverlap(normalizedA, normalizedB);

        if (overlap >= AMBIGUOUS_MIN_OVERLAP) {
          pairs.push({ productA: toRef(a), productB: toRef(b), confidence: "MEDIUM", basis: "normalized_tokens_overlap" });
        }
      }
    }
  }

  return attachListingCounts(pairs);
}

function toRef(row: RawProductRow): PotentialDuplicateProductRef {
  return { id: row.id, name: row.name, brand: row.brand, listingCount: 0 };
}

async function attachListingCounts(pairs: PotentialDuplicatePair[]): Promise<PotentialDuplicatePair[]> {
  if (pairs.length === 0) {
    return pairs;
  }

  const productIds = Array.from(new Set(pairs.flatMap((pair) => [pair.productA.id, pair.productB.id])));

  const { data, error } = await supabaseAdmin.from("listings").select("product_id").in("product_id", productIds);

  if (error) {
    console.error("[product-identity] listing-count lookup failed:", error.message);

    return pairs;
  }

  const counts = new Map<string, number>();

  for (const row of (data ?? []) as Array<{ product_id: string }>) {
    counts.set(row.product_id, (counts.get(row.product_id) ?? 0) + 1);
  }

  return pairs.map((pair) => ({
    ...pair,
    productA: { ...pair.productA, listingCount: counts.get(pair.productA.id) ?? 0 },
    productB: { ...pair.productB, listingCount: counts.get(pair.productB.id) ?? 0 },
  }));
}
