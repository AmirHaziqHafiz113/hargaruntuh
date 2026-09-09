/**
 * Pure logic for the Social Publishing Queue's campaign model: "ONE
 * PRODUCT + ONE SALE EVENT = ONE SOCIAL CAMPAIGN." No database, no
 * network, no DeepSeek/Tavily — every decision here is a deterministic
 * function of already-stored facts (product/deal status, last posted
 * price, publishedAt).
 *
 * Replaces the previous "one product = one social post, ever" rule
 * (0026_social_posts_product_uniqueness.sql's original global
 * `unique(product_id)` index) with "one product = one social post PER
 * SALE EVENT" — a product may become eligible for a brand-new campaign
 * later, but only under the two narrow cases below, never merely because
 * an unrelated fact (another listing, another seller, a title/score/image
 * change) happened to change.
 */

/** Recommended default (task section 6). */
export const SOCIAL_PRODUCT_COOLDOWN_DAYS = 7;
/** A repost of the SAME still-active deal is only worth it once the price has dropped by at least this fraction. */
export const MATERIAL_REPOST_PRICE_DROP_RATIO = 0.1;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * "A campaign is still IN PROGRESS for this product" — the set that gates
 * `hasBlockingCampaign` below. Deliberately narrower than
 * src/social/candidate-decision.ts's PRODUCT_BLOCKING_SOCIAL_STATUSES (the
 * set 0026_social_posts_product_uniqueness.sql's partial unique index
 * still uses, unchanged, to stop a literal duplicate row for the same
 * sale_event_key+platform): this set EXCLUDES `published` on purpose — a
 * published campaign is a CONCLUDED sale event, not one still "in
 * progress". Once published, the product's eligibility for a NEW campaign
 * is decided by the cooldown/materially-cheaper rules below, never by an
 * indefinite block. `rejected`/`cancelled` are excluded from both sets —
 * a campaign that was never published never blocks anything.
 */
export const CAMPAIGN_IN_PROGRESS_STATUSES = ["draft", "pending_review", "approved", "scheduled", "publishing", "failed"] as const;

/**
 * A deterministic fingerprint for "this specific sale opportunity" — built
 * ONLY from stable facts (task section 9: "Do not use timestamps/capture
 * IDs/random queue IDs as factual inputs"). Two concurrent generation
 * attempts that both see the SAME product, SAME deal, and SAME current
 * price compute the IDENTICAL key — that convergence is what lets
 * 0026_social_posts_product_uniqueness.sql's `(sale_event_key, platform)`
 * partial unique index reject a genuine duplicate at the database layer
 * (task section 10/K) rather than relying on application timing alone.
 *
 * Deliberately does NOT fold in title, score, benchmark, image, or any
 * other fact section 7 explicitly lists as "must never trigger a repost"
 * — only productId + dealId + price ever participate. A different LISTING
 * or SELLER for the same product, with the same deal/price, is not even
 * representable here (there is no listingId/marketplace input at all) —
 * canonical identity stays products.id, exactly as task section 7
 * requires.
 *
 * `currentPrice` is rounded to the cent so ordinary floating-point/display
 * noise never produces two different keys for what is, factually, the
 * same price — the eligibility rule (evaluateSaleEventEligibility below)
 * is what actually decides whether a genuinely different price is
 * "material" enough to justify a new campaign; this key only needs to be
 * stable and reproducible for the SAME snapshot, not itself judge
 * materiality.
 */
export function buildSaleEventKey(productId: string, dealId: string, currentPrice: number): string {
  const priceCents = Math.round(currentPrice * 100);

  return `${productId}:${dealId}:${priceCents}`;
}

export interface LastPublishedCampaign {
  dealId: string;
  /** The campaign's own stored price snapshot (social_posts.source_current_price) — the SAME value every platform delivery row in that campaign shares (task section 1). */
  price: number;
  /** When the campaign first actually went live on any platform — the earliest `published_at` among its delivery rows. */
  publishedAt: string;
}

export interface SaleEventEligibilityInput {
  /** True when this product currently has ANY campaign whose delivery rows are still in a blocking status (task section 2's shared blocking-status set) — a campaign still awaiting review/approval/publishing, or a failed attempt not yet retried/resolved. Nothing else matters until this clears. */
  hasBlockingCampaign: boolean;
  /** The most recent PUBLISHED campaign for this product, or null if this product has never had one (first-time eligible). */
  lastPublishedCampaign: LastPublishedCampaign | null;
  /** The deal currently being considered for a new campaign. */
  candidateDealId: string;
  candidatePrice: number;
  now: Date;
}

export interface SaleEventEligibilityVerdict {
  eligible: boolean;
  reason?: string;
}

/**
 * The one entry point deciding whether `candidateDealId`/`candidatePrice`
 * represents a genuinely NEW sale event for this product (task section 6):
 *
 *   - a campaign still in progress (not yet published, rejected, or
 *     cancelled) always blocks a new one outright — there is nothing to
 *     compare against yet.
 *   - no prior PUBLISHED campaign at all -> eligible (first time).
 *   - a prior published campaign exists -> the 7-day cooldown must have
 *     elapsed, AND EITHER:
 *       CASE A — a different deal is now the active/qualifying one for
 *         this product (the old one is no longer it) -> a new episode.
 *       CASE B — the SAME deal remains the active one, but the price has
 *         dropped by at least MATERIAL_REPOST_PRICE_DROP_RATIO since the
 *         last published campaign -> materially better, worth reposting.
 *
 * `candidateDealId`/`candidatePrice` are only ever supplied for a deal
 * that ALREADY passed this codebase's own normal active-deal/social
 * eligibility checks (src/social/eligibility.ts, untouched) — this
 * function adds the sale-event layer on top, never replaces those checks.
 */
export function evaluateSaleEventEligibility(input: SaleEventEligibilityInput): SaleEventEligibilityVerdict {
  if (input.hasBlockingCampaign) {
    return { eligible: false, reason: "This product already has a campaign in progress." };
  }

  if (!input.lastPublishedCampaign) {
    return { eligible: true };
  }

  const cooldownMs = SOCIAL_PRODUCT_COOLDOWN_DAYS * ONE_DAY_MS;
  const elapsedMs = input.now.getTime() - new Date(input.lastPublishedCampaign.publishedAt).getTime();

  if (elapsedMs < cooldownMs) {
    return { eligible: false, reason: `Cooldown period (${SOCIAL_PRODUCT_COOLDOWN_DAYS} days) has not passed since the last published campaign.` };
  }

  const sameDeal = input.candidateDealId === input.lastPublishedCampaign.dealId;

  if (!sameDeal) {
    // CASE A: a different, currently-qualifying deal has taken over as
    // this product's active one — the earlier sale episode is over.
    return { eligible: true };
  }

  // CASE B: the same deal is still the active one — only a materially
  // lower price justifies a new campaign.
  const materialPriceThreshold = input.lastPublishedCampaign.price * (1 - MATERIAL_REPOST_PRICE_DROP_RATIO);

  if (input.candidatePrice <= materialPriceThreshold) {
    return { eligible: true };
  }

  return { eligible: false, reason: "Price has not dropped materially since the last published campaign." };
}

export interface SocialPostHistoryRow {
  productId: string;
  dealId: string | null;
  campaignId: string | null;
  status: string;
  sourceCurrentPrice: number | null;
  publishedAt: string | null;
}

export interface ProductSaleHistorySummary {
  hasBlockingCampaign: boolean;
  lastPublishedCampaign: LastPublishedCampaign | null;
}

/**
 * Reduces every existing social_posts row (across every platform/campaign)
 * into one summary per product — the exact input evaluateSaleEventEligibility
 * needs. Pure: src/social/queue-generation.ts owns the one query that loads
 * `rows` from the database; this function only groups/aggregates what it's
 * handed.
 *
 * `hasBlockingCampaign` uses CAMPAIGN_IN_PROGRESS_STATUSES (this module's
 * own set, excluding `published`) — NOT the caller's DB-level blocking-set
 * — so a product with only a published campaign correctly falls through
 * to the cooldown/price comparison below instead of being permanently
 * blocked. Notably, this check reads only `row.status` — never
 * `campaignId`/`sale_event_key` — so it is unaffected by either field being
 * null.
 *
 * "Last published campaign" is chosen by the LATEST publishedAt among
 * PUBLISHED rows, grouping by campaignId (a campaign's own price/deal are
 * shared across every one of its delivery rows — task section 1 — so any
 * one published row from the winning campaign carries the right
 * dealId/price; publishedAt itself is the EARLIEST among that campaign's
 * own published rows, i.e. when it FIRST went live on any platform).
 *
 * LEGACY ROWS (campaignId/saleEventKey null — every row created before this
 * campaign model shipped; 0026_social_posts_product_uniqueness.sql
 * deliberately never backfills either field, see that migration's own doc):
 * the grouping key falls back to `row.dealId`, then `row.publishedAt`, so a
 * legacy PRODUCT's own published history still counts fully — it is never
 * silently dropped merely because campaignId is null. This also solves
 * cross-platform double-counting for FREE: two legacy rows (an "x" row and
 * a "threads" row) created for the SAME deal, both with campaignId null,
 * fall back to the SAME key (their shared dealId) and are therefore
 * grouped into ONE campaign — never counted as two separate sale events.
 * (A legacy row with a null dealId — theoretically only a manual post,
 * which never has a product_id and is already excluded upstream by
 * loadProductSaleHistoryRows — falls back to publishedAt, its last resort,
 * so it is never silently dropped either; two such rows only coincide if
 * their publishedAt values are byte-identical, an acceptable, harmless
 * edge case for data this function was never able to attribute to a deal
 * in the first place.)
 */
export function summarizeProductSaleHistory(rows: readonly SocialPostHistoryRow[]): Map<string, ProductSaleHistorySummary> {
  const inProgressStatuses: ReadonlySet<string> = new Set(CAMPAIGN_IN_PROGRESS_STATUSES);
  const byProduct = new Map<string, SocialPostHistoryRow[]>();

  for (const row of rows) {
    const list = byProduct.get(row.productId) ?? [];

    list.push(row);
    byProduct.set(row.productId, list);
  }

  const summaries = new Map<string, ProductSaleHistorySummary>();

  for (const [productId, productRows] of byProduct) {
    const hasBlockingCampaign = productRows.some((row) => inProgressStatuses.has(row.status));

    const publishedRows = productRows.filter((row) => row.status === "published" && row.dealId && row.publishedAt !== null);
    const byCampaign = new Map<string, SocialPostHistoryRow[]>();

    for (const row of publishedRows) {
      const key = row.campaignId ?? row.dealId ?? row.publishedAt ?? "";
      const list = byCampaign.get(key) ?? [];

      list.push(row);
      byCampaign.set(key, list);
    }

    let lastPublishedCampaign: LastPublishedCampaign | null = null;
    let latestCampaignPublishedAtMs = -Infinity;

    for (const campaignRows of byCampaign.values()) {
      const earliestPublishedAt = campaignRows.reduce((earliest, row) => {
        const ms = Date.parse(row.publishedAt as string);

        return ms < earliest ? ms : earliest;
      }, Infinity);
      // "Which campaign is the most recent" is decided by its own
      // earliest-published moment — the first time IT went live.
      const representative = campaignRows[0];

      if (earliestPublishedAt > latestCampaignPublishedAtMs) {
        latestCampaignPublishedAtMs = earliestPublishedAt;
        lastPublishedCampaign = {
          dealId: representative.dealId as string,
          price: representative.sourceCurrentPrice ?? 0,
          publishedAt: new Date(earliestPublishedAt).toISOString(),
        };
      }
    }

    summaries.set(productId, { hasBlockingCampaign, lastPublishedCampaign });
  }

  return summaries;
}
