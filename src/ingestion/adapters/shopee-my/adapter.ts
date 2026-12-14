/**
 * The real Shopee MY adapter skeleton.
 *
 * Makes NO live network requests: load() only calls whatever
 * ShopeeCatalogProvider it was given (types.ts) — a dependency the caller
 * supplies, never an HTTP client this file owns. Depending on the interface
 * rather than a concrete provider is what lets Cheapskit swap acquisition
 * methods later (official Shopee capability, Shopee Affiliate tooling/feed,
 * an approved third-party provider, ...) without rewriting this adapter or
 * the generic ingestion engine — see the task this shipped under.
 */

import { APIFY_DISCOVERY_SUB_ID, buildShopeeAffiliateUrl, getShopeeAffiliateId } from "@/shopee/affiliate-url";
import type { IngestionAdapter, IngestionLoadContext, IngestionRunContext, NormalizedListing, PersistedIngestionItem } from "../../types";
import { checkShopeeMyConfiguration, SUPPORTED_SHOPEE_MY_PROVIDER } from "./configuration";
import { mapShopeeItemToListing } from "./normalize";
import { DISCOVERY_RUN_OUTCOME_REQUESTS } from "@/discovery/config";
import { configuredSupabaseHost, getRequestMeter } from "@/lib/observability/request-meter";
import { apifyMandatoryRequestsAfterLoad } from "@/shopee/apify-request-plan";
import { loadApifyShopeeConfig } from "./providers/apify/configuration";
import { ApifyShopeeProvider } from "./providers/apify/provider";
import type { ShopeeCatalogItem, ShopeeCatalogProvider, ShopeeDiscoverQuery } from "./types";

/** Must match the `data_sources.slug` this source will use once its row is added (see supabase/migrations/0011_shopee_my_source.sql, not yet executed). */
export const SHOPEE_MY_SOURCE_SLUG = "shopee-my";

/**
 * Light runtime shape-check before handing a raw item to
 * mapShopeeItemToListing(). `raw` arrives as `unknown` from the generic
 * engine (adapter.normalize(raw: unknown), src/ingestion/types.ts) — a real
 * provider's output is not guaranteed to match ShopeeCatalogItem at runtime
 * just because it's typed that way at compile time. Mirrors
 * local-fixture-adapter.ts's own defensive guard for the same reason.
 */
function assertShopeeCatalogItem(raw: unknown): ShopeeCatalogItem {
  if (raw === null || typeof raw !== "object") {
    throw new Error("Shopee catalog item must be an object");
  }

  const item = raw as Partial<ShopeeCatalogItem>;

  if (
    item.itemId === undefined ||
    item.shopId === undefined ||
    item.title === undefined ||
    item.shopName === undefined ||
    item.currentPrice === undefined
  ) {
    throw new Error(
      "Shopee catalog item is missing one of: itemId, shopId, title, shopName, currentPrice"
    );
  }

  return item as ShopeeCatalogItem;
}

/**
 * Builds a real Shopee MY adapter over an ALREADY CONSTRUCTED
 * ShopeeCatalogProvider. This factory makes no network requests itself and
 * does not decide which provider implementation to use — that decision
 * belongs entirely to the caller. See createShopeeMyAdapterFromEnv below for
 * the registry's own resolution, which today always refuses: no provider
 * implementation ships in this phase.
 */
export interface ShopeeMyAdapterOptions {
  /**
   * Source-specific follow-up run by the engine after a SUCCEEDED import, given
   * the catalog items that were persisted (see IngestionAdapter.afterIngestion).
   * Omitted by default: a bare adapter does nothing beyond ingestion.
   */
  verifyPersisted?: (persisted: PersistedIngestionItem[], context: IngestionRunContext) => Promise<unknown>;
  /**
   * Builds a generated affiliate URL from a listing's product URL (or undefined
   * if none can be built). Attached as `defaultAffiliateUrl`, which persistence
   * only ever applies when the listing has no affiliate URL yet.
   */
  defaultAffiliateUrlFor?: (productUrl: string) => string | undefined;
  /**
   * Smart Discovery hooks (src/discovery/run-integration.ts). Used ONLY for runs the scheduler started:
   * `resolve` reads the planned search target (one request) and `recordOutcome` stores the result against it
   * (one request). A manual run never touches either, so Run Now keeps using the configured keyword.
   */
  discovery?: {
    resolve: () => Promise<{ selectionId: string; keyword: string } | null>;
    recordOutcome: (selection: { selectionId: string; keyword: string }, result: { persistedListingIds: string[]; report: unknown; importRunId: string }) => Promise<unknown>;
  };
}

export function createShopeeMyAdapter(
  provider: ShopeeCatalogProvider,
  query: ShopeeDiscoverQuery = {},
  options: ShopeeMyAdapterOptions = {}
): IngestionAdapter {
  const { verifyPersisted, defaultAffiliateUrlFor, discovery } = options;
  // Per-run state: an adapter instance is created for exactly one run.
  let activeSelection: { selectionId: string; keyword: string } | null = null;

  return {
    ...(verifyPersisted
      ? {
          async afterIngestion(persisted: PersistedIngestionItem[], context: IngestionRunContext): Promise<void> {
            const report = await verifyPersisted(persisted, context);

            if (activeSelection && discovery) {
              await discovery.recordOutcome(activeSelection, { persistedListingIds: persisted.map((item) => item.listingId), report, importRunId: context.runId });
            }
          },
        }
      : {}),

    sourceSlug: SHOPEE_MY_SOURCE_SLUG,

    async load(context?: IngestionLoadContext): Promise<unknown[]> {
      // Cloudflare Workers Free allows 50 external subrequests per invocation. A run of this source opts
      // in to the metered envelope (no-op unless an admin-triggered scope exists — cron and local
      // runs are untouched): from here the hard cap applies and optional work is gated.
      const meter = getRequestMeter();

      if (meter) {
        // Never run under the envelope with a meter that is not actually counting. By now this invocation has
        // already made requests it REQUIRED (admin auth, source lookups) to the Supabase host: if the meter did
        // not see them, it is not attached to the real fetch path — fail closed rather than run unmetered.
        meter.assertObserving(configuredSupabaseHost());
        meter.arm();
      }

      // Scheduled runs hunt the planned discovery target; everything else uses the configured query unchanged.
      activeSelection = context?.trigger === "scheduled" && discovery ? await discovery.resolve() : null;

      const refs = await provider.discoverProducts(activeSelection ? { ...query, keyword: activeSelection.keyword } : query);
      const items = await provider.fetchProducts(refs);

      // The Apify response is in hand: everything still REQUIRED (per-item persistence, run finish,
      // the whole verification tail) is now reserved, so optional work can only take what is left.
      meter?.setMandatoryReserve(apifyMandatoryRequestsAfterLoad(items.length) + (activeSelection ? DISCOVERY_RUN_OUTCOME_REQUESTS : 0));

      return items;
    },

    normalize(raw: unknown): NormalizedListing {
      const listing = mapShopeeItemToListing(assertShopeeCatalogItem(raw));
      const defaultAffiliateUrl = defaultAffiliateUrlFor?.(listing.productUrl);

      return defaultAffiliateUrl ? { ...listing, defaultAffiliateUrl } : listing;
    },
  };
}

/**
 * The registry's factory (src/ingestion/registry.ts `createAdapter`) — must
 * match `() => IngestionAdapter` with no arguments, so provider resolution
 * happens here.
 *
 * Refuses (throws) unless SHOPEE_MY_PROVIDER is set to a supported value
 * ("apify") and that provider's own credentials are present. Constructing the
 * adapter makes no network request; the single Apify call happens later, in
 * adapter.load(), and only when a run is actually started (admin "Run now"
 * or an enabled schedule — scheduling is NOT enabled by this code).
 *
 * getSourceRunnability()/checkSourcePreconditions() already refuse an
 * unconfigured source before this is called; the throws are a backstop and,
 * inside run-source.ts's try/catch, become a typed "internal_error".
 */
export function createShopeeMyAdapterFromEnv(): IngestionAdapter {
  const readiness = checkShopeeMyConfiguration();

  if (!readiness.configured) {
    throw new Error(`Shopee MY source is not configured (missing: ${readiness.missing.join(", ")})`);
  }

  if (process.env.SHOPEE_MY_PROVIDER !== SUPPORTED_SHOPEE_MY_PROVIDER) {
    throw new Error(
      `Unsupported SHOPEE_MY_PROVIDER value — only "${SUPPORTED_SHOPEE_MY_PROVIDER}" has an implementation.`
    );
  }

  const config = loadApifyShopeeConfig();
  const affiliateId = getShopeeAffiliateId();

  if (!affiliateId) {
    // Name only — never a value. Ingestion proceeds; listings just get no generated affiliate URL.
    console.warn("[shopee-apify] SHOPEE_AFFILIATE_ID is not set — listings will be stored without a generated affiliate URL.");
  }

  return createShopeeMyAdapter(
    new ApifyShopeeProvider(config),
    { keyword: config.keyword, limit: config.maxProducts },
    // Apify rows are candidates only: deals come from the capped, Shopee-specific verification, never the generic sweep.
    {
      defaultAffiliateUrlFor: affiliateId
        ? (productUrl) => buildShopeeAffiliateUrl({ productUrl, affiliateId, subId: APIFY_DISCOVERY_SUB_ID }) ?? undefined
        : undefined,
      // Lazy: keeps the Supabase-backed Shopee pipeline out of this module's static imports (the registry and
      // its pure-logic callers import this file), and only loads it when a run actually finishes.
      verifyPersisted: async (persisted, context) => (await import("@/shopee/apify-post-ingestion")).runApifyPostIngestion(persisted, context),
      // Lazy for the same reason: the discovery repository pulls in the Supabase client.
      discovery: {
        resolve: async () => (await import("@/discovery/run-integration")).resolveScheduledSelection(),
        recordOutcome: async (selection, result) =>
          (await import("@/discovery/run-integration")).recordScheduledOutcome(selection, result),
      },
    }
  );
}
