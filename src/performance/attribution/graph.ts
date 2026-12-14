/**
 * Deterministic attribution graph. For every affiliate click it resolves as many of these nodes as the data honestly
 * supports, and never fabricates a missing one:
 *
 *   click -> campaign/source -> social post (-> Stage 12 angle/variant) -> deal -> product -> listing -> merchant
 *         -> marketplace -> acquisition (discovery selection / import run)
 *
 * Joins use only keys that really exist: affiliate_clicks.campaign == social_posts.campaign_id (+ source == platform),
 * affiliate_clicks.deal_id, listings.product_id, and discovery_selections.outcome.listingIds. Partial attribution is
 * reported as such (FULL / PARTIAL / MINIMAL / UNATTRIBUTED), ambiguity is flagged rather than guessed.
 */

import type { AttributedClick, AttributionFlag, AttributionQuality, ClickRow, DealRow, ListingRow, PerformanceInput, PostRow, SelectionRow } from "../types";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Social campaign ids are UUIDs; on-site placement tokens ("homepage-trending") are not, and are not orphans. */
export const looksLikeCampaignId = (value: string | null): value is string => value !== null && UUID.test(value);

export interface AttributionIndex {
  postsByCampaign: Map<string, PostRow[]>;
  selectionByListing: Map<string, SelectionRow>;
  listingCountByProduct: Map<string, number>;
}

export function buildAttributionIndex(input: Pick<PerformanceInput, "posts" | "selections" | "listings">): AttributionIndex {
  const postsByCampaign = new Map<string, PostRow[]>();

  for (const post of input.posts) {
    if (!post.campaignId) continue;

    const list = postsByCampaign.get(post.campaignId) ?? [];

    list.push(post);
    postsByCampaign.set(post.campaignId, list);
  }

  // A listing belongs to at most one selection's persisted set; if two selections claim it the NEWER consumption wins.
  const selectionByListing = new Map<string, SelectionRow>();

  for (const selection of [...input.selections].sort((a, b) => Date.parse(a.consumedAt ?? "0") - Date.parse(b.consumedAt ?? "0"))) {
    for (const listingId of selection.listingIds) selectionByListing.set(listingId, selection);
  }

  const listingCountByProduct = new Map<string, number>();

  for (const listing of input.listings.values()) listingCountByProduct.set(listing.productId, (listingCountByProduct.get(listing.productId) ?? 0) + 1);

  return { postsByCampaign, selectionByListing, listingCountByProduct };
}

function resolvePost(click: ClickRow, index: AttributionIndex, flags: AttributionFlag[]): PostRow | null {
  if (!looksLikeCampaignId(click.campaign)) return null;

  const candidates = index.postsByCampaign.get(click.campaign) ?? [];

  if (candidates.length === 0) {
    flags.push("orphan_campaign");

    return null;
  }

  let pool = candidates;

  if (click.source) {
    const sameSource = candidates.filter((post) => post.platform === click.source);

    if (sameSource.length > 0) pool = sameSource;
  }

  if (new Set(pool.map((post) => post.platform)).size > 1 || new Set(pool.map((post) => post.dealId)).size > 1) {
    flags.push("ambiguous_post");

    return null;
  }

  if (pool.length === 1) return pool[0];

  // Several content versions of the same deal on the same platform: take the latest one already published at click time.
  const clickedAt = Date.parse(click.clickedAt);
  const published = pool.filter((post) => post.publishedAt !== null && Date.parse(post.publishedAt) <= clickedAt).sort((a, b) => Date.parse(b.publishedAt!) - Date.parse(a.publishedAt!));

  flags.push("post_version_chosen");

  return published[0] ?? [...pool].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

export function attributeClick(click: ClickRow, input: Pick<PerformanceInput, "deals" | "listings" | "listingsNotLoaded">, index: AttributionIndex): AttributedClick {
  const flags: AttributionFlag[] = [];
  const post = resolvePost(click, index, flags);
  const listing: ListingRow | null = input.listings.get(click.listingId) ?? null;
  const notLoaded = listing === null && input.listingsNotLoaded.has(click.listingId);

  if (listing === null) flags.push(notLoaded ? "details_not_loaded" : "listing_not_found");

  let deal: DealRow | null = null;

  if (click.dealId) {
    deal = input.deals.get(click.dealId) ?? null;

    if (deal === null) flags.push("deal_not_found");
  } else if (post?.dealId) {
    deal = input.deals.get(post.dealId) ?? null;

    if (deal) flags.push("deal_inferred_from_post");
  } else {
    flags.push("missing_deal_link");
  }

  const productId = click.productId ?? listing?.productId ?? null;

  if (productId === null) flags.push("missing_product_link");

  if (listing && !listing.isActive) flags.push("inactive_listing");

  if (click.dealId === null && listing && (index.listingCountByProduct.get(listing.productId) ?? 0) > 1) flags.push("ambiguous_listing_relationship");

  if (post) {
    if (post.status !== "published" || post.publishedAt === null) flags.push("click_on_unpublished_post");
    else if (Date.parse(click.clickedAt) < Date.parse(post.publishedAt)) flags.push("click_before_publish");
  }

  const known = listing !== null;
  const marketplaceKnown = listing?.marketplaceName !== undefined && listing !== null;
  const quality: AttributionQuality =
    post && deal && productId && known && marketplaceKnown ? "FULL" : (post || deal) && productId && known ? "PARTIAL" : known || notLoaded ? "MINIMAL" : "UNATTRIBUTED";

  return { click, quality, post, deal, listing, selection: index.selectionByListing.get(click.listingId) ?? null, flags };
}

export function attributeAll(input: PerformanceInput): AttributedClick[] {
  const index = buildAttributionIndex(input);

  return input.clicks.map((click) => attributeClick(click, input, index));
}
