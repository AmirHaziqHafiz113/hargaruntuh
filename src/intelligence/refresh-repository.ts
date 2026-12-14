/**
 * Reads that decide WHICH product deserves fresh intelligence next (batch queries, no N+1), plus the one-time
 * backfill source. Every read degrades to null (= unavailable → the job simply does nothing this tick).
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { REFRESH } from "./config";
import { loadStates } from "./repository";
import type { RefreshCandidate } from "./refresh-priority";

type Row = Record<string, unknown>;
const DAY_MS = 86_400_000;

export interface RefreshProduct {
  id: string;
  name: string;
  brand: string | null;
}

export interface RefreshPlan {
  candidates: RefreshCandidate[];
  products: Map<string, RefreshProduct>;
  states: Awaited<ReturnType<typeof loadStates>>;
}

async function ids(query: PromiseLike<{ data: unknown; error: unknown }>, pick: (row: Row) => unknown): Promise<string[]> {
  const { data, error } = await query;

  if (error) {
    throw new Error("query failed");
  }

  return ((data ?? []) as Row[]).map(pick).filter((value): value is string => typeof value === "string");
}

export async function loadRefreshPlan(now: Date, plannedKeyword: string | null): Promise<RefreshPlan | null> {
  try {
    const recentSince = new Date(now.getTime() - REFRESH.RECENT_DISCOVERY_DAYS * DAY_MS).toISOString();
    const clickSince = new Date(now.getTime() - REFRESH.CLICK_WINDOW_DAYS * DAY_MS).toISOString();

    const [dealProducts, recent, clickRows] = await Promise.all([
      ids(supabaseAdmin.from("deals").select("listing:listings!inner ( product_id )").eq("status", "active").limit(50), (row) => (row.listing as { product_id?: string } | null)?.product_id),
      supabaseAdmin.from("listings").select("product_id, first_seen_at").eq("is_active", true).gte("first_seen_at", recentSince).order("first_seen_at", { ascending: false }).limit(50),
      supabaseAdmin.from("affiliate_clicks").select("product_id").not("product_id", "is", null).gte("clicked_at", clickSince).limit(3000),
    ]);

    if (recent.error || clickRows.error) {
      return null;
    }

    const discoveredAt = new Map<string, string>();

    for (const row of (recent.data ?? []) as Row[]) {
      if (typeof row.product_id === "string") discoveredAt.set(row.product_id, String(row.first_seen_at));
    }

    const clicks = new Map<string, number>();

    for (const row of (clickRows.data ?? []) as Row[]) {
      if (typeof row.product_id === "string") clicks.set(row.product_id, (clicks.get(row.product_id) ?? 0) + 1);
    }

    const topClicked = [...clicks.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([id]) => id);
    const productIds = [...new Set([...dealProducts, ...topClicked, ...discoveredAt.keys()])].slice(0, REFRESH.CANDIDATE_LIMIT);

    if (productIds.length === 0) {
      return { candidates: [], products: new Map(), states: new Map() };
    }

    const [productRows, states] = await Promise.all([supabaseAdmin.from("products").select("id, name, brand").in("id", productIds).limit(REFRESH.CANDIDATE_LIMIT), loadStates(productIds)]);

    if (productRows.error || states === null) {
      return null;
    }

    const products = new Map(((productRows.data ?? []) as Row[]).map((row) => [String(row.id), { id: String(row.id), name: String(row.name), brand: typeof row.brand === "string" ? row.brand : null } satisfies RefreshProduct]));
    const dealSet = new Set(dealProducts);
    const keyword = plannedKeyword?.toLowerCase().trim() ?? "";

    const candidates: RefreshCandidate[] = productIds
      .filter((id) => products.has(id))
      .map((id) => {
        const state = states.get(id);

        return {
          productId: id,
          hasActiveDeal: dealSet.has(id),
          matchesPlannedTarget: keyword !== "" && (products.get(id)?.name.toLowerCase().includes(keyword) ?? false),
          clicks30d: clicks.get(id) ?? 0,
          discoveredAt: discoveredAt.get(id) ?? null,
          lastObservationAt: state?.lastSuccessAt ?? null,
          lastAttemptAt: state?.lastAttemptAt ?? null,
          consecutiveFailures: state?.consecutiveFailures ?? 0,
        };
      });

    return { candidates, products, states };
  } catch (error) {
    console.warn("[intelligence] refresh plan load failed:", error instanceof Error ? error.message : "unknown error");

    return null;
  }
}

export interface BackfillDeal {
  dealId: string;
  productId: string;
  listingTitle: string;
  observations: Array<{ merchantName: string; price: number; url: string; observedAt: string; identityConfidence: string; productTitle?: string }>;
}

/** Active/recent deals whose stored `reason.marketBenchmark` observations can seed the store — DB only, no retailer calls. */
export async function loadBackfillDeals(limit: number): Promise<BackfillDeal[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select("id, reason, listing:listings!inner ( product_id, title )")
      .order("updated_at", { ascending: false })
      .limit(limit);

    if (error) {
      return null;
    }

    const out: BackfillDeal[] = [];

    for (const row of (data ?? []) as Row[]) {
      const reason = row.reason as { marketBenchmark?: { observations?: BackfillDeal["observations"] } } | null;
      const observations = reason?.marketBenchmark?.observations;
      const listing = row.listing as { product_id?: string; title?: string } | null;

      if (Array.isArray(observations) && observations.length > 0 && listing?.product_id && listing.title) {
        out.push({ dealId: String(row.id), productId: listing.product_id, listingTitle: listing.title, observations });
      }
    }

    return out;
  } catch {
    return null;
  }
}

export async function loadKnownRetailerHostnames(): Promise<ReadonlySet<string> | null> {
  try {
    const { listActiveRetailerSources } = await import("@/shopee/market/on-demand-retail-acquisition");

    return new Set((await listActiveRetailerSources()).map((source) => source.hostname));
  } catch {
    return null;
  }
}
