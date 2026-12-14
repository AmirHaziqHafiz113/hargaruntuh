import type { ClickRow, DealRow, ListingRow, PerformanceInput, PostRow, SelectionRow } from "./types";

export const NOW = new Date("2026-10-20T12:00:00.000Z");
const DAY = 86_400_000;
const HOUR = 3_600_000;

export const daysAgo = (days: number): string => new Date(NOW.getTime() - days * DAY).toISOString();
export const at = (base: string, hours: number): string => new Date(Date.parse(base) + hours * HOUR).toISOString();

export const uuid = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

export const listing = (n: number, overrides: Partial<ListingRow> = {}): ListingRow => ({
  id: `l${n}`, productId: `p${n}`, productName: `Product ${n}`, productSlug: `product-${n}`, category: "Audio", marketplaceId: "m1", marketplaceName: "Shopee", merchantName: "Senheng", isActive: true, ...overrides,
});

export const deal = (n: number, overrides: Partial<DealRow> = {}): DealRow => ({ id: `d${n}`, status: "active", listingId: `l${n}`, detectedAt: daysAgo(10), ...overrides });

export const click = (id: number, overrides: Partial<ClickRow> = {}): ClickRow => ({
  id, listingId: "l1", dealId: null, productId: null, marketplaceId: "m1", campaign: null, source: null, placement: null, clickedAt: daysAgo(1), ...overrides,
});

export const post = (id: string, overrides: Partial<PostRow> = {}): PostRow => ({
  id, dealId: "d1", productId: "p1", platform: "x", status: "published", campaignId: uuid(1), createdAt: daysAgo(10), publishedAt: daysAgo(9), scheduledAt: null, generationSource: "automated", angle: "PRICE_DROP", variant: "deterministic-v0", marketingScore: 70, ...overrides,
});

export const selection = (id: string, listingIds: string[], overrides: Partial<SelectionRow> = {}): SelectionRow => ({ id, targetId: `t-${id}`, keyword: `kw ${id}`, category: "audio", importRunId: `run-${id}`, consumedAt: daysAgo(5), listingIds, ...overrides });

export function makeInput(overrides: Partial<PerformanceInput> = {}): PerformanceInput {
  return {
    now: NOW,
    clicks: [],
    clicksTruncated: false,
    windowCounts: { c7: 0, p7: 0, c30: 0, p30: 0, c90: 0 },
    posts: [],
    postsTruncated: false,
    deals: new Map([["d1", deal(1)]]),
    listings: new Map([["l1", listing(1)]]),
    listingsNotLoaded: new Set(),
    selections: [],
    runs: [],
    funnelCounts: { listingsIngested: 0, dealsActive: 0 },
    capabilities: { marketingColumns: true, productOnClicks: true },
    loadWarnings: [],
    ...overrides,
  };
}

export interface GroupSpec {
  platform?: string;
  angle?: string | null;
  variant?: string | null;
  posts: number;
  clicksPerPost: number;
  status?: string;
  /** Offset so groups do not share ids. */
  seed: number;
}

/** Published posts (spread over distinct days, all matured) with clicks inside their 48h horizon. */
export function scenario(specs: GroupSpec[]): { posts: PostRow[]; clicks: ClickRow[]; deals: Map<string, DealRow>; listings: Map<string, ListingRow> } {
  const posts: PostRow[] = [];
  const clicks: ClickRow[] = [];
  const deals = new Map<string, DealRow>();
  const listings = new Map<string, ListingRow>();
  let clickId = 1;

  for (const spec of specs) {
    for (let i = 0; i < spec.posts; i += 1) {
      const n = spec.seed * 100 + i;
      const publishedAt = daysAgo(3 + i + (spec.seed % 3));

      listings.set(`l${n}`, listing(n));
      deals.set(`d${n}`, deal(n));
      posts.push(post(`post-${n}`, { dealId: `d${n}`, productId: `p${n}`, platform: spec.platform ?? "x", angle: spec.angle === undefined ? "PRICE_DROP" : spec.angle, variant: spec.variant === undefined ? "deterministic-v0" : spec.variant, status: spec.status ?? "published", publishedAt: spec.status && spec.status !== "published" ? null : publishedAt, campaignId: uuid(n + 1000) }));

      for (let k = 0; k < spec.clicksPerPost; k += 1) {
        clicks.push(click(clickId++, { listingId: `l${n}`, dealId: `d${n}`, productId: `p${n}`, campaign: uuid(n + 1000), source: spec.platform ?? "x", clickedAt: at(publishedAt, 1 + (k % 40)) }));
      }
    }
  }

  return { posts, clicks, deals, listings };
}
