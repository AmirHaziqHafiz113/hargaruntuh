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
 */

import "server-only";

import { simulateShopeeRefreshDemand, type ShopeeRefreshPriority } from "@/shopee/refresh-queue";
import { supabaseAdmin } from "@/lib/supabase-admin";
import type { MetricValue } from "@/lib/admin/types";

export const REFRESH_QUEUE_VIEW_LIMIT = 200;

export interface ShopeeRefreshQueueKpis {
  dueNow: MetricValue;
  pending: MetricValue;
  claimed: MetricValue;
  userActionRequired: MetricValue;
  completedToday: MetricValue;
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

export interface ShopeeRefreshQueueViewData {
  kpis: ShopeeRefreshQueueKpis;
  rows: ShopeeRefreshQueueRow[];
}

async function countResultToMetric(
  resultPromise: PromiseLike<{ count: number | null; error: { message: string } | null }>,
  label: string
): Promise<MetricValue> {
  try {
    const { count, error } = await resultPromise;

    if (error) {
      console.error(`[admin-shopee-refresh-queue] ${label} count query failed:`, error.message);

      return { status: "error" };
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    console.error(`[admin-shopee-refresh-queue] ${label} count query threw:`, error);

    return { status: "error" };
  }
}

function startOfTodayIso(now: Date): string {
  const start = new Date(now);

  start.setHours(0, 0, 0, 0);

  return start.toISOString();
}

export async function loadShopeeRefreshQueueView(now: Date = new Date()): Promise<ShopeeRefreshQueueViewData> {
  const [demand, pending, claimed, userActionRequired, completedToday, rowsResult] = await Promise.all([
    simulateShopeeRefreshDemand(now).catch((error) => {
      console.error("[admin-shopee-refresh-queue] simulateShopeeRefreshDemand threw:", error);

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
    supabaseAdmin
      .from("shopee_listing_refresh_state")
      .select("listing_id, priority, refresh_reason, next_refresh_at, queue_status, failure_count, listing:listings(last_seen_at, product:products(name, slug))")
      .order("priority", { ascending: true })
      .order("next_refresh_at", { ascending: true })
      .limit(REFRESH_QUEUE_VIEW_LIMIT),
  ]);

  const kpis: ShopeeRefreshQueueKpis = {
    dueNow: demand ? { status: "ok", value: demand.totalDue } : { status: "error" },
    pending,
    claimed,
    userActionRequired,
    completedToday,
  };

  if (rowsResult.error || !rowsResult.data) {
    if (rowsResult.error) console.error("[admin-shopee-refresh-queue] queue rows query failed:", rowsResult.error.message);

    return { kpis, rows: [] };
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

  return { kpis, rows };
}
