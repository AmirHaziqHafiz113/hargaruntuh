/**
 * Server-only read model for the "Shopee Refresh Queue" admin section (task
 * section 15). Every consumer must already be behind requireAdmin() — this
 * module does not gate auth itself, same convention as
 * src/lib/admin/monitoring/freshness-queries.ts.
 *
 * KPI counts are cheap `{count:'exact', head:true}` queries (no row
 * transfer). The queue table is ONE bounded, paginated-in-spirit query
 * (limited to REFRESH_QUEUE_VIEW_LIMIT rows, worst-first) — never one query
 * per row. Zero DeepSeek/Tavily/Shopee-HTTP calls anywhere in this module.
 *
 * STABILITY FIX ("CHEAPSKIT PRODUCTION STABILITY HARDENING"): the previous
 * version's queue-ROWS query (unlike its five KPI sibling queries in the
 * same `Promise.all`) was NOT wrapped in its own try/catch — a rejected
 * promise from that one query would make the WHOLE `Promise.all` reject,
 * which this function did not catch either, which the calling page
 * (/admin/sources/shopee) ALSO did not catch — an uncaught exception all
 * the way up to the page render. Whether or not `shopee_listing_refresh_state`
 * existing in production was the exact trigger, this was a genuine,
 * demonstrable inconsistency (5 of 6 parallel queries defensive, 1 not) and
 * is fixed here by (a) wrapping every query the same way and (b) this
 * function itself never throwing — it always resolves to a `status` the
 * caller can render safely. `classifyDbError` (src/lib/db/schema-capability.ts)
 * is the SAME "is this an unapplied migration, a real outage, or a genuine
 * bug" distinction already proven for `service_usage_events` (0028) in
 * src/lib/observability/usage-events.ts, applied here instead of a second,
 * bespoke implementation. A per-isolate circuit breaker avoids repeating a
 * query already confirmed to fail against a missing table on every later
 * call in this isolate's lifetime — the same production-incident lesson.
 */

import "server-only";

import { simulateShopeeRefreshDemand, type ShopeeRefreshPriority } from "@/shopee/refresh-queue";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { classifyDbError, createSchemaCircuitBreaker, type DbCapabilityStatus } from "@/lib/db/schema-capability";
import type { MetricValue } from "@/lib/admin/types";

export const REFRESH_QUEUE_VIEW_LIMIT = 200;

const schemaCircuitBreaker = createSchemaCircuitBreaker();

export interface ShopeeRefreshQueueKpis {
  dueNow: MetricValue;
  pending: MetricValue;
  claimed: MetricValue;
  userActionRequired: MetricValue;
  completedToday: MetricValue;
  /** Due-right-now counts broken down by priority (task Part 9: "Queue: P1 Due / P2 Due / P3 Due / P4 Due") — reuses simulateShopeeRefreshDemand's own breakdown, never a second computation. */
  dueByPriority: Record<ShopeeRefreshPriority, number> | null;
}

export interface ShopeeRefreshQueueRow {
  listingId: string;
  productName: string;
  productSlug: string | null;
  priority: ShopeeRefreshPriority;
  reason: string;
  lastSeenAt: string | null;
  nextRefreshAt: string;
  queueStatus: "idle" | "pending" | "claimed" | "user_action_required";
  failureCount: number;
}

export type ShopeeRefreshQueueViewStatus = "ok" | "unavailable";

export interface ShopeeRefreshQueueViewData {
  status: ShopeeRefreshQueueViewStatus;
  /** Only meaningful when status === "unavailable". */
  reason?: DbCapabilityStatus;
  kpis: ShopeeRefreshQueueKpis;
  rows: ShopeeRefreshQueueRow[];
}

const UNAVAILABLE_KPIS: ShopeeRefreshQueueKpis = {
  dueNow: { status: "error" },
  pending: { status: "error" },
  claimed: { status: "error" },
  userActionRequired: { status: "error" },
  completedToday: { status: "error" },
  dueByPriority: null,
};

async function countResultToMetric(
  resultPromise: PromiseLike<{ count: number | null; error: { message: string; code?: string } | null }>,
  label: string
): Promise<MetricValue> {
  try {
    const { count, error } = await resultPromise;

    if (error) {
      if (!schemaCircuitBreaker.observe(error)) {
        console.error(`[admin-shopee-refresh-queue] ${label} count query failed:`, error.message);
      }

      return { status: "error" };
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    if (!schemaCircuitBreaker.observe(error)) {
      console.error(`[admin-shopee-refresh-queue] ${label} count query threw:`, error);
    }

    return { status: "error" };
  }
}

function startOfTodayIso(now: Date): string {
  const start = new Date(now);

  start.setHours(0, 0, 0, 0);

  return start.toISOString();
}

export async function loadShopeeRefreshQueueView(now: Date = new Date()): Promise<ShopeeRefreshQueueViewData> {
  // Circuit breaker (task Part 2/6): once this isolate has confirmed the
  // table is missing, skip straight to the degraded response — never
  // repeat five KPI queries + a rows query every single admin page load
  // (and every claim of "is it due now" the simulation would otherwise
  // also attempt) against a table already known not to exist.
  if (schemaCircuitBreaker.isConfirmedMissing()) {
    return { status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", kpis: UNAVAILABLE_KPIS, rows: [] };
  }

  try {
    const [demand, pending, claimed, userActionRequired, completedToday, rowsResult] = await Promise.all([
      simulateShopeeRefreshDemand(now).catch((error) => {
        if (!schemaCircuitBreaker.observe(error)) {
          console.error("[admin-shopee-refresh-queue] simulateShopeeRefreshDemand threw:", error);
        }

        return null;
      }),
      countResultToMetric(
        supabaseAdmin.from("shopee_listing_refresh_state").select("listing_id", { count: "exact", head: true }).eq("queue_status", "pending"),
        "pending"
      ),
      countResultToMetric(
        supabaseAdmin.from("shopee_listing_refresh_state").select("listing_id", { count: "exact", head: true }).eq("queue_status", "claimed"),
        "claimed"
      ),
      countResultToMetric(
        supabaseAdmin.from("shopee_listing_refresh_state").select("listing_id", { count: "exact", head: true }).eq("queue_status", "user_action_required"),
        "user_action_required"
      ),
      countResultToMetric(
        supabaseAdmin
          .from("shopee_listing_refresh_state")
          .select("listing_id", { count: "exact", head: true })
          .gte("last_completed_at", startOfTodayIso(now)),
        "completed_today"
      ),
      // THE FIX: this query used to sit outside any try/catch of its own —
      // now wrapped by this function's own outer try/catch, exactly like
      // every sibling above.
      supabaseAdmin
        .from("shopee_listing_refresh_state")
        .select("listing_id, priority, refresh_reason, next_refresh_at, queue_status, failure_count, listing:listings(last_seen_at, product:products(name, slug))")
        .order("priority", { ascending: true })
        .order("next_refresh_at", { ascending: true })
        .limit(REFRESH_QUEUE_VIEW_LIMIT),
    ]);

    if (schemaCircuitBreaker.isConfirmedMissing()) {
      return { status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", kpis: UNAVAILABLE_KPIS, rows: [] };
    }

    const kpis: ShopeeRefreshQueueKpis = {
      dueNow: demand ? { status: "ok", value: demand.totalDue } : { status: "error" },
      pending,
      claimed,
      userActionRequired,
      completedToday,
      dueByPriority: demand ? demand.dueByPriority : null,
    };

    if (rowsResult.error || !rowsResult.data) {
      if (rowsResult.error && schemaCircuitBreaker.observe(rowsResult.error)) {
        return { status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", kpis: UNAVAILABLE_KPIS, rows: [] };
      }

      if (rowsResult.error) console.error("[admin-shopee-refresh-queue] queue rows query failed:", rowsResult.error.message);

      return { status: "ok", kpis, rows: [] };
    }

    type RawRow = {
      listing_id: string;
      priority: ShopeeRefreshPriority;
      refresh_reason: string;
      next_refresh_at: string;
      queue_status: ShopeeRefreshQueueRow["queueStatus"];
      failure_count: number;
      listing: { last_seen_at: string | null; product: { name: string; slug: string } | null } | null;
    };

    const rows: ShopeeRefreshQueueRow[] = (rowsResult.data as unknown as RawRow[]).map((row) => ({
      listingId: row.listing_id,
      productName: row.listing?.product?.name ?? "Unknown product",
      productSlug: row.listing?.product?.slug ?? null,
      priority: row.priority,
      reason: row.refresh_reason,
      lastSeenAt: row.listing?.last_seen_at ?? null,
      nextRefreshAt: row.next_refresh_at,
      queueStatus: row.queue_status,
      failureCount: row.failure_count,
    }));

    return { status: "ok", kpis, rows };
  } catch (error) {
    // The safety net THE FIX above is really about — no matter what threw
    // (a schema-missing rejection that slipped past an inner guard, a
    // genuine connection failure, anything), this function itself never
    // propagates an exception to its caller.
    const reason = classifyDbError(error);

    if (reason === "FEATURE_SCHEMA_MISSING") {
      schemaCircuitBreaker.observe(error);
    } else {
      console.error("[admin-shopee-refresh-queue] loadShopeeRefreshQueueView threw unexpectedly:", error);
    }

    return { status: "unavailable", reason, kpis: UNAVAILABLE_KPIS, rows: [] };
  }
}
