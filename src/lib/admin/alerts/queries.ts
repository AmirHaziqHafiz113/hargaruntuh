/**
 * Server-only admin reads for /admin/alerts. Uses `supabaseAdmin`:
 * `price_alerts`/`price_alert_events` have RLS enabled with NO public
 * policy at all (supabase/migrations/0014_price_alerts.sql — they hold an
 * email address, PII), so this is the only client that can read them. Every
 * caller must already be behind requireAdmin() (src/lib/auth/admin.ts);
 * this file does not check authorization itself.
 *
 * -----------------------------------------------------------------------------
 * Search strategy — email vs. product title
 * -----------------------------------------------------------------------------
 * A query containing "@" is treated as an EXACT (normalized) email match —
 * never a partial/fuzzy substring search on email, which would turn this
 * search box into an email-enumeration tool. Anything else searches product
 * title via the same bounded-candidate-id technique used throughout this
 * codebase's admin search (src/lib/admin/deals/queries.ts,
 * src/lib/admin/social/queries.ts): a small discovery query resolves to a
 * set of candidate `price_alerts.id` values, which becomes ONE `.in()`
 * filter on the real, paginated query — pagination stays fully
 * database-level even while searching.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and returns an "error" result instead.
 */

import "server-only";

import { maskEmail, normalizeEmail } from "@/alerts/email";
import type { PriceAlertStatus, PriceAlertTriggerMode } from "@/alerts/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";

import {
  type AdminAlertFilters,
  type AdminAlertPageResult,
  type AdminAlertRow,
  type AdminAlertSummaryResult,
} from "./types";

const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_SEARCH_CANDIDATES = 500;
const MAX_EMAIL_MATCHES = 50;

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

async function findAlertIdsByEmail(normalizedEmail: string): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("price_alerts")
      .select("id")
      .eq("email", normalizedEmail)
      .limit(MAX_EMAIL_MATCHES);

    if (error) {
      console.error("[admin-alerts] candidate query failed (email):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-alerts] candidate query threw (email):", error);

    return [];
  }
}

async function findAlertIdsByProductName(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin
      .from("price_alerts")
      .select("id, product:products!inner ( name )")
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("product.name", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-alerts] candidate query failed (product.name):", error.message);

      return [];
    }

    return ((data ?? []) as unknown as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-alerts] candidate query threw (product.name):", error);

    return [];
  }
}

/** Resolves `filters.query` to a bounded candidate id set, or null when there is no search at all — see the module doc for the email-vs-product-name branch. */
async function findCandidateAlertIds(query: string): Promise<Set<string> | null> {
  if (query.length === 0) {
    return null;
  }

  if (query.includes("@")) {
    const ids = await findAlertIdsByEmail(normalizeEmail(query));

    return new Set(ids);
  }

  const words = splitSearchWords(query);
  const ids = await findAlertIdsByProductName(words);

  return new Set(ids.slice(0, MAX_SEARCH_CANDIDATES));
}

function buildAdminAlertSelect(filterByMarketplace: boolean): string {
  const listingRelation = filterByMarketplace
    ? "listing:listings!inner ( marketplace:marketplaces!inner ( name, slug ) )"
    : "listing:listings ( marketplace:marketplaces ( name, slug ) )";

  return `
    id,
    email,
    trigger_mode,
    target_price,
    status,
    created_at,
    confirmed_at,
    last_triggered_at,
    product:products!inner ( name, slug ),
    ${listingRelation}
  `;
}

interface RawAdminAlertRow {
  id: string;
  email: string;
  trigger_mode: PriceAlertTriggerMode;
  target_price: number | string | null;
  status: PriceAlertStatus;
  created_at: string;
  confirmed_at: string | null;
  last_triggered_at: string | null;
  product: { name: string; slug: string | null } | null;
  listing: { marketplace: { name: string; slug: string } | null } | null;
}

function mapAdminAlertRow(row: RawAdminAlertRow): AdminAlertRow | null {
  if (!row.product) {
    return null;
  }

  return {
    id: row.id,
    // Masked at the query layer, not at render time — see src/alerts/email.ts's
    // maskEmail. The raw address never leaves this module for the list
    // view, so a rendering bug can never accidentally leak it into the
    // main table.
    maskedEmail: maskEmail(row.email),
    productName: row.product.name,
    productSlug: row.product.slug,
    marketplaceName: row.listing?.marketplace?.name ?? null,
    marketplaceSlug: row.listing?.marketplace?.slug ?? null,
    triggerMode: row.trigger_mode,
    targetPrice: toNullableNumber(row.target_price),
    status: row.status,
    createdAt: row.created_at,
    confirmedAt: row.confirmed_at,
    lastTriggeredAt: row.last_triggered_at,
  };
}

/**
 * The admin alerts list: searched/filtered/sorted/paginated per `filters`.
 * Same proven two-query strategy as getAdminSocialPostsPage — a
 * `head: true, count: 'exact'` query for the true total, then a ranged data
 * query clamped to it.
 */
export async function getAdminAlertsPage(filters: AdminAlertFilters): Promise<AdminAlertPageResult> {
  try {
    const candidateIds = await findCandidateAlertIds(filters.query);

    if (candidateIds !== null && candidateIds.size === 0) {
      return { status: "ok", alerts: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
    }

    const filterByMarketplace = filters.marketplaceSlug !== undefined;
    const select = buildAdminAlertSelect(filterByMarketplace);

    let countQuery = supabaseAdmin.from("price_alerts").select(select, { count: "exact", head: true });
    countQuery = applyAdminAlertFilters(countQuery, filters, filterByMarketplace, candidateIds);

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-alerts] count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    let dataQuery = supabaseAdmin.from("price_alerts").select(select);
    dataQuery = applyAdminAlertFilters(dataQuery, filters, filterByMarketplace, candidateIds);

    switch (filters.sort) {
      case "oldest":
        dataQuery = dataQuery.order("created_at", { ascending: true });
        break;
      case "recently-triggered":
        dataQuery = dataQuery.order("last_triggered_at", { ascending: false, nullsFirst: false });
        break;
      case "target-price":
        dataQuery = dataQuery.order("target_price", { ascending: true, nullsFirst: false });
        break;
      case "newest":
      default:
        dataQuery = dataQuery.order("created_at", { ascending: false });
        break;
    }

    dataQuery = dataQuery.order("id", { ascending: true }).range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-alerts] page query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawAdminAlertRow[];
    const alerts = rows.map(mapAdminAlertRow).filter((row): row is AdminAlertRow => row !== null);

    return { status: "ok", alerts, page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-alerts] page query threw:", error);

    return { status: "error" };
  }
}

// See src/lib/admin/social/queries.ts's identical `applyFilters` helper for
// why `any` is the pragmatic choice here: the Supabase query builder's
// generic type narrows differently at every `.eq()`/`.is()` call, and this
// helper is shared between the count and data queries specifically so
// neither duplicates the filter-application logic.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function applyAdminAlertFilters(query: any, filters: AdminAlertFilters, filterByMarketplace: boolean, candidateIds: Set<string> | null) {
  let next = query;

  if (filters.status !== "all") {
    next = next.eq("status", filters.status);
  }
  if (filters.triggerMode !== "all") {
    next = next.eq("trigger_mode", filters.triggerMode);
  }
  if (filterByMarketplace) {
    next = next.eq("listing.marketplace.slug", filters.marketplaceSlug);
  }
  if (candidateIds !== null) {
    next = next.in("id", Array.from(candidateIds));
  }

  return next;
}

/**
 * Five small `{count:'exact', head:true}` queries (four on price_alerts by
 * status, one on price_alert_events for pending/failed notifications) —
 * never a fetch-all-then-count-in-JS. Same pattern as
 * getAdminSocialSummary.
 */
export async function getAdminAlertSummary(): Promise<AdminAlertSummaryResult> {
  try {
    const [pendingConfirmation, active, triggered, unsubscribed, pendingNotifications, failedNotifications] =
      await Promise.all([
        supabaseAdmin.from("price_alerts").select("*", { count: "exact", head: true }).eq("status", "pending_confirmation"),
        supabaseAdmin.from("price_alerts").select("*", { count: "exact", head: true }).eq("status", "active"),
        supabaseAdmin.from("price_alerts").select("*", { count: "exact", head: true }).eq("status", "triggered"),
        supabaseAdmin.from("price_alerts").select("*", { count: "exact", head: true }).eq("status", "unsubscribed"),
        supabaseAdmin.from("price_alert_events").select("*", { count: "exact", head: true }).eq("status", "pending"),
        supabaseAdmin.from("price_alert_events").select("*", { count: "exact", head: true }).eq("status", "failed"),
      ]);

    for (const result of [pendingConfirmation, active, triggered, unsubscribed, pendingNotifications, failedNotifications]) {
      if (result.error) {
        console.error("[admin-alerts] summary count failed:", result.error.message);

        return { status: "error" };
      }
    }

    return {
      status: "ok",
      summary: {
        pendingConfirmation: pendingConfirmation.count ?? 0,
        active: active.count ?? 0,
        triggeredEvents: triggered.count ?? 0,
        unsubscribed: unsubscribed.count ?? 0,
        pendingNotifications: (pendingNotifications.count ?? 0) + (failedNotifications.count ?? 0),
      },
    };
  } catch (error) {
    console.error("[admin-alerts] summary count threw:", error);

    return { status: "error" };
  }
}

export interface AlertModerationContext {
  id: string;
  status: PriceAlertStatus;
}

/** Fresh state for exactly one alert, immediately before an admin action validates/applies a transition — mirrors src/lib/admin/social/queries.ts's loadSocialPostForModeration. */
export async function loadAlertForModeration(id: string): Promise<AlertModerationContext | null> {
  try {
    const { data, error } = await supabaseAdmin.from("price_alerts").select("id, status").eq("id", id).maybeSingle();

    if (error) {
      console.error("[admin-alerts] moderation lookup failed:", error.message);

      return null;
    }

    if (!data) {
      return null;
    }

    return data as AlertModerationContext;
  } catch (error) {
    console.error("[admin-alerts] moderation lookup threw:", error);

    return null;
  }
}

/**
 * The full, unmasked email for exactly one alert — a deliberate, separate
 * detail lookup, never included in the main list query above (this task's
 * own "require an explicit detail view rather than exposing it in the main
 * table" rule).
 */
export async function loadAlertEmailForDetail(id: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.from("price_alerts").select("email").eq("id", id).maybeSingle();

    if (error) {
      console.error("[admin-alerts] email detail lookup failed:", error.message);

      return null;
    }

    return (data as { email: string } | null)?.email ?? null;
  } catch (error) {
    console.error("[admin-alerts] email detail lookup threw:", error);

    return null;
  }
}
