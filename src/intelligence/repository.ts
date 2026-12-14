/**
 * Database access for Price & Market Intelligence (supabaseAdmin only). Every read degrades to "unavailable"
 * (null) rather than throwing: an intelligence outage must never look like evidence either way — callers treat null
 * as "no information", which is NOT a negative verdict.
 *
 * Query shapes are batch-friendly by design: one request loads a key's observations, one loads a listing's history,
 * one loads a product's sibling listings WITH their price_history embedded (no N+1).
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { MARKET, REFRESH, RETENTION } from "./config";
import type { ObservationInput, PricePoint, VariantSafety } from "./types";

type Row = Record<string, unknown>;

const DAY_MS = 86_400_000;

function warn(message: string, error: unknown): void {
  console.warn(`[intelligence] ${message}: ${error && typeof error === "object" && "message" in error ? String((error as { message: unknown }).message) : "unknown error"}`);
}

export interface StoredObservation extends ObservationInput {
  id: number;
  queryKey: string;
  productId: string | null;
  listingId: string | null;
  evidenceSource: string;
  expiresAt: string;
}

function toStored(row: Row): StoredObservation {
  return {
    id: Number(row.id),
    queryKey: String(row.query_key),
    productId: typeof row.product_id === "string" ? row.product_id : null,
    listingId: typeof row.listing_id === "string" ? row.listing_id : null,
    merchantName: String(row.merchant_name),
    hostname: String(row.hostname),
    sourceType: row.source_type as ObservationInput["sourceType"],
    productTitle: typeof row.product_title === "string" ? row.product_title : null,
    price: Number(row.price),
    url: String(row.url),
    availability: (row.availability as ObservationInput["availability"]) ?? "unknown",
    identityConfidence: row.identity_confidence as ObservationInput["identityConfidence"],
    variantSafety: row.variant_safety as VariantSafety,
    observedAt: String(row.observed_at),
    isOfficialRrp: row.is_official_rrp === true,
    evidenceSource: String(row.evidence_source ?? "retail_acquisition"),
    expiresAt: String(row.expires_at ?? ""),
  };
}

/** Observations for an identity key still inside the evidence window — ONE request. null = unavailable. */
export async function loadObservationsByKey(queryKey: string, now: Date): Promise<StoredObservation[] | null> {
  try {
    const since = new Date(now.getTime() - MARKET.RRP_FRESH_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin
      .from("market_price_observations")
      .select("*")
      .eq("query_key", queryKey)
      .gte("observed_at", since)
      .order("observed_at", { ascending: false })
      .limit(60);

    if (error) {
      warn("observation read failed", error);

      return null;
    }

    return ((data ?? []) as Row[]).map(toStored);
  } catch (error) {
    warn("observation read threw", error);

    return null;
  }
}

export interface NewObservationRow {
  query_key: string;
  product_id: string | null;
  listing_id: string | null;
  hostname: string;
  merchant_name: string;
  source_type: ObservationInput["sourceType"];
  product_title: string | null;
  price: number;
  currency: string;
  url: string;
  availability: string;
  identity_confidence: string;
  variant_safety: VariantSafety;
  evidence_quality: string;
  is_official_rrp: boolean;
  evidence_source: "retail_acquisition" | "existing_deal_backfill" | "official_rrp";
  observed_at: string;
  observed_day: string;
  expires_at: string;
  metadata: Record<string, unknown>;
}

/** Upserts a batch — ONE request. Re-observing a URL the same day updates it in place (unique key). */
export async function upsertObservations(rows: readonly NewObservationRow[]): Promise<boolean> {
  if (rows.length === 0) {
    return true;
  }

  try {
    const { error } = await supabaseAdmin.from("market_price_observations").upsert([...rows], { onConflict: "query_key,url,observed_day" });

    if (error) {
      warn("observation upsert failed", error);

      return false;
    }

    return true;
  } catch (error) {
    warn("observation upsert threw", error);

    return false;
  }
}

/** A listing's own price points (ONE request). null = unavailable. */
export async function loadListingPricePoints(listingId: string): Promise<PricePoint[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("price_history")
      .select("price, observed_at")
      .eq("listing_id", listingId)
      .order("observed_at", { ascending: false })
      .limit(1000);

    if (error) {
      warn("price history read failed", error);

      return null;
    }

    return ((data ?? []) as Row[]).map((row) => ({ price: Number(row.price), observedAt: String(row.observed_at) }));
  } catch (error) {
    warn("price history read threw", error);

    return null;
  }
}

export interface SiblingListingHistory {
  listingId: string;
  title: string;
  currentPrice: number;
  merchantName: string | null;
  points: PricePoint[];
}

/** All active listings of a canonical product with their price_history embedded — ONE request (no N+1). */
export async function loadProductListingHistories(productId: string): Promise<SiblingListingHistory[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("listings")
      .select("id, title, current_price, merchant:merchants ( name ), price_history ( price, observed_at )")
      .eq("product_id", productId)
      .eq("is_active", true)
      .limit(25);

    if (error) {
      warn("product listing history read failed", error);

      return null;
    }

    return ((data ?? []) as Row[]).map((row) => ({
      listingId: String(row.id),
      title: String(row.title ?? ""),
      currentPrice: Number(row.current_price),
      merchantName: (row.merchant as { name?: string } | null)?.name ?? null,
      points: ((row.price_history ?? []) as Row[]).map((point) => ({ price: Number(point.price), observedAt: String(point.observed_at) })),
    }));
  } catch (error) {
    warn("product listing history read threw", error);

    return null;
  }
}

export interface IntelligenceState {
  productId: string;
  lastAttemptAt: string;
  lastSuccessAt: string | null;
  attempts: number;
  consecutiveFailures: number;
  lastResult: string | null;
  observationCount: number;
}

export async function loadStates(productIds: readonly string[]): Promise<Map<string, IntelligenceState> | null> {
  if (productIds.length === 0) {
    return new Map();
  }

  try {
    const { data, error } = await supabaseAdmin.from("market_intelligence_state").select("*").in("product_id", [...productIds]).limit(500);

    if (error) {
      warn("state read failed", error);

      return null;
    }

    return new Map(
      ((data ?? []) as Row[]).map((row) => [
        String(row.product_id),
        {
          productId: String(row.product_id),
          lastAttemptAt: String(row.last_attempt_at),
          lastSuccessAt: typeof row.last_success_at === "string" ? row.last_success_at : null,
          attempts: Number(row.attempts ?? 0),
          consecutiveFailures: Number(row.consecutive_failures ?? 0),
          lastResult: typeof row.last_result === "string" ? row.last_result : null,
          observationCount: Number(row.observation_count ?? 0),
        } satisfies IntelligenceState,
      ])
    );
  } catch (error) {
    warn("state read threw", error);

    return null;
  }
}

export async function countAttemptsSince(sinceIso: string): Promise<number | null> {
  try {
    const { count, error } = await supabaseAdmin.from("market_intelligence_state").select("product_id", { count: "exact", head: true }).gte("last_attempt_at", sinceIso).neq("last_result", "backfilled");

    return error ? null : (count ?? 0);
  } catch {
    return null;
  }
}

export async function recordAttempt(
  previous: IntelligenceState | undefined,
  productId: string,
  result: { ok: boolean; label: string; observationCount: number; /** Compact run summary (run-diagnostics.ts); stored in `last_result` in place of the bare label. */ diagnostics?: string },
  now: Date
): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin.from("market_intelligence_state").upsert(
      {
        product_id: productId,
        last_attempt_at: now.toISOString(),
        last_success_at: result.ok ? now.toISOString() : (previous?.lastSuccessAt ?? null),
        attempts: (previous?.attempts ?? 0) + 1,
        consecutive_failures: result.ok ? 0 : (previous?.consecutiveFailures ?? 0) + 1,
        last_result: result.diagnostics ?? result.label,
        observation_count: result.observationCount,
      },
      { onConflict: "product_id" }
    );

    return !error;
  } catch {
    return false;
  }
}

/** Marks products whose historical deal evidence was already folded into the observation store. */
export async function markBackfilled(productIds: readonly string[], now: Date): Promise<boolean> {
  if (productIds.length === 0) return true;

  try {
    const { error } = await supabaseAdmin.from("market_intelligence_state").upsert(
      productIds.map((productId) => ({ product_id: productId, last_attempt_at: now.toISOString(), attempts: 0, consecutive_failures: 0, last_result: "backfilled", observation_count: 0 })),
      { onConflict: "product_id", ignoreDuplicates: true }
    );

    return !error;
  } catch {
    return false;
  }
}

/** Retention: bounded delete of observations older than the retention window. price_history is never touched. */
export async function deleteExpiredObservations(now: Date): Promise<number | null> {
  try {
    const cutoff = new Date(now.getTime() - RETENTION.OBSERVATION_RETENTION_DAYS * DAY_MS).toISOString();
    const { data, error } = await supabaseAdmin.from("market_price_observations").select("id").lt("observed_at", cutoff).order("observed_at", { ascending: true }).limit(RETENTION.DELETE_BATCH);

    if (error) {
      warn("retention select failed", error);

      return null;
    }

    const ids = ((data ?? []) as Row[]).map((row) => Number(row.id));

    if (ids.length === 0) {
      return 0;
    }

    const { error: deleteError } = await supabaseAdmin.from("market_price_observations").delete().in("id", ids);

    return deleteError ? null : ids.length;
  } catch (error) {
    warn("retention threw", error);

    return null;
  }
}

export const REFRESH_WINDOW_DAYS = REFRESH.CLICK_WINDOW_DAYS;
