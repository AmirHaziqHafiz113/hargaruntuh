/**
 * Retailer onboarding — Phase 1 of Promo Discovery.
 *
 * Turns an admin-submitted (name, root URL) pair into the minimum existing
 * Cheapskit rows needed for a future collector to attach to: one
 * `marketplaces` row (the retailer/domain) plus one `data_sources` row of
 * `source_type = 'web-crawl'` (this retailer's future crawl source).
 *
 * Deliberately does NOT:
 *   - make any network request or DNS lookup (see url.ts's own doc)
 *   - create `discovered_pages` or any other new table — Phase 2's concern
 *   - register a `web-crawl` adapter in src/ingestion/registry.ts — leaving
 *     it unregistered is what keeps a newly-created source inert: every
 *     existing runnability/schedulability check (getSourceRunnability,
 *     getSourceSchedulingCapability) already reports "not_registered" for
 *     any slug the registry doesn't know, so /admin/sources' existing Run
 *     Now / Manage Schedule UI already renders this source as un-runnable
 *     with ZERO changes to that logic. Registering an adapter is Phase 2+'s
 *     job, once a real collector exists to run.
 *
 * Server-only: reaches the database through `supabaseAdmin`. Callers own
 * authentication (`requireAdmin()`) — this module owns resolution only, the
 * same split as src/operations/imports/run-source.ts.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { deriveRetailerDataSourceSlug, deriveRetailerSlug } from "./identity";
import { WEB_CRAWL_SOURCE_TYPE, type OnboardRetailerResult, type WebCrawlSourceConfigurationV1 } from "./types";
import { normalizeRootUrl } from "./url";

const UNIQUE_VIOLATION = "23505";
const MAX_NAME_LENGTH = 200;

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === UNIQUE_VIOLATION
  );
}

interface MarketplaceRow {
  id: string;
  website_url: string | null;
}

async function selectMarketplaceBySlug(slug: string): Promise<MarketplaceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("marketplaces")
    .select("id, website_url")
    .eq("slug", slug)
    .maybeSingle();

  if (error) {
    console.error("[retailers] marketplace lookup failed:", error.message);

    return null;
  }

  return (data as MarketplaceRow | null) ?? null;
}

function extractHostname(url: string | null): string | null {
  if (!url) {
    return null;
  }

  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * A marketplace row found by slug is only ever REUSED when its own
 * `website_url` resolves to the SAME hostname the admin just submitted —
 * this is the actual identity check, not the slug match alone. A slug
 * collision against an unrelated marketplace (different hostname, e.g. an
 * existing seeded marketplace, or a previously onboarded retailer whose
 * derived slug happens to coincide) is reported as a conflict and never
 * silently reused or overwritten.
 */
function matchesHostname(existing: MarketplaceRow, hostname: string): boolean {
  return extractHostname(existing.website_url) === hostname;
}

type MarketplaceResolution =
  | { status: "ok"; marketplaceId: string }
  | { status: "conflict"; reason: string }
  | { status: "error" };

const MARKETPLACE_CONFLICT: MarketplaceResolution = {
  status: "conflict",
  reason: "A different marketplace already uses this identifier. Try a more specific retailer name.",
};

async function resolveMarketplace(
  slug: string,
  hostname: string,
  name: string,
  rootUrl: string
): Promise<MarketplaceResolution> {
  const existing = await selectMarketplaceBySlug(slug);

  if (existing) {
    return matchesHostname(existing, hostname)
      ? { status: "ok", marketplaceId: existing.id }
      : MARKETPLACE_CONFLICT;
  }

  const { data, error } = await supabaseAdmin
    .from("marketplaces")
    .insert({ name, slug, website_url: rootUrl, is_active: true })
    .select("id")
    .single();

  if (!error && data) {
    return { status: "ok", marketplaceId: (data as { id: string }).id };
  }

  // A concurrent onboarding request for the same retailer won the insert —
  // re-read and verify identity the same way, rather than treating the
  // race as a failure.
  if (isUniqueViolation(error)) {
    const winner = await selectMarketplaceBySlug(slug);

    if (winner) {
      return matchesHostname(winner, hostname) ? { status: "ok", marketplaceId: winner.id } : MARKETPLACE_CONFLICT;
    }
  }

  console.error("[retailers] marketplace insert failed:", error);

  return { status: "error" };
}

interface DataSourceRow {
  id: string;
  name: string;
}

async function selectDataSourceBySlug(slug: string): Promise<DataSourceRow | null> {
  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .select("id, name")
    .eq("slug", slug)
    .maybeSingle();

  if (error) {
    console.error("[retailers] data source lookup failed:", error.message);

    return null;
  }

  return (data as DataSourceRow | null) ?? null;
}

/**
 * Validates and resolves an admin-submitted retailer into the two rows
 * described in this module's doc, idempotently: submitting the same
 * retailer (by normalized hostname) again returns `already_exists` rather
 * than creating a duplicate `marketplaces` or `data_sources` row.
 *
 * The created `data_sources` row is inert by construction:
 *   - `source_type: 'web-crawl'` has no registry entry (see module doc),
 *     so it can never actually run or be scheduled.
 *   - `is_active: true` — this reflects genuine administrative state (a
 *     real, onboarded retailer, not a placeholder) rather than being
 *     conflated with runnability, which the registry gate already owns.
 *   - `schedule_enabled` is left at its column default (`false`) — this
 *     function never touches scheduling columns at all.
 */
export async function onboardRetailer(input: { name: string; rootUrl: string }): Promise<OnboardRetailerResult> {
  const name = input.name.trim();

  if (name.length === 0) {
    return { status: "invalid", reason: "Enter a retailer name." };
  }

  if (name.length > MAX_NAME_LENGTH) {
    return { status: "invalid", reason: "Retailer name is too long." };
  }

  const normalized = normalizeRootUrl(input.rootUrl);

  if (!normalized.ok) {
    return { status: "invalid", reason: normalized.reason };
  }

  const { href: rootUrl, hostname } = normalized.value;
  const marketplaceSlug = deriveRetailerSlug(hostname);
  const dataSourceSlug = deriveRetailerDataSourceSlug(marketplaceSlug);

  const marketplace = await resolveMarketplace(marketplaceSlug, hostname, name, rootUrl);

  if (marketplace.status !== "ok") {
    return marketplace;
  }

  const existingSource = await selectDataSourceBySlug(dataSourceSlug);

  if (existingSource) {
    return { status: "already_exists", dataSourceName: existingSource.name };
  }

  const configuration: WebCrawlSourceConfigurationV1 = { version: 1, rootUrl, hostname };

  const { data, error } = await supabaseAdmin
    .from("data_sources")
    .insert({
      marketplace_id: marketplace.marketplaceId,
      name,
      slug: dataSourceSlug,
      source_type: WEB_CRAWL_SOURCE_TYPE,
      is_active: true,
      configuration,
    })
    .select("id")
    .single();

  if (!error && data) {
    return {
      status: "created",
      marketplaceId: marketplace.marketplaceId,
      dataSourceId: (data as { id: string }).id,
      dataSourceName: name,
    };
  }

  // A concurrent request for the same retailer won this insert too.
  if (isUniqueViolation(error)) {
    const winner = await selectDataSourceBySlug(dataSourceSlug);

    if (winner) {
      return { status: "already_exists", dataSourceName: winner.name };
    }
  }

  console.error("[retailers] data source insert failed:", error);

  return { status: "error" };
}
