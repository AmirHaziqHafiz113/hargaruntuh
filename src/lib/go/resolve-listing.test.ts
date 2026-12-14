import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { resolveRedirectTarget } from "./resolve-listing";

const LISTING_ID = "11111111-1111-1111-1111-111111111111";

/** A web-crawl-sourced listing: affiliate_url is always null (task item 5 — no affiliate integration exists yet), but product_url is always a real retailer page. */
function mockListingAndDeal(
  listing: { affiliate_url: string | null; product_url: string; is_active?: boolean; marketplace?: { id: string } | null },
  dealRow: { id: string } | null = null
) {
  fromSpy.mockImplementation((table: string) => {
    if (table === "listings") {
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({
                data: {
                  id: LISTING_ID,
                  marketplace_id: "marketplace-1",
                  product_id: "product-1",
                  affiliate_url: listing.affiliate_url,
                  product_url: listing.product_url,
                  is_active: listing.is_active ?? true,
                  marketplace: listing.marketplace === undefined ? { id: "marketplace-1" } : listing.marketplace,
                },
                error: null,
              }),
          }),
        }),
      };
    }

    // deals — resolveActiveDealId's own chained .eq().eq().lte().or().maybeSingle()
    return {
      select: () => ({
        eq: () => ({
          eq: () => ({
            lte: () => ({
              or: () => ({
                maybeSingle: () => Promise.resolve({ data: dealRow, error: null }),
              }),
            }),
          }),
        }),
      }),
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("resolveRedirectTarget — affiliate_url / product_url fallback (task item 4/5)", () => {
  it("redirects a Cheapskit-generated Shopee an_redir affiliate_url exactly as stored (no change to /go needed)", async () => {
    const generated =
      "https://s.shopee.com.my/an_redir?origin_link=https%3A%2F%2Fshopee.com.my%2Fx-i.222.111&affiliate_id=1&sub_id=apify-discovery";

    mockListingAndDeal({ affiliate_url: generated, product_url: "https://shopee.com.my/x-i.222.111" });

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target?.destinationUrl.toString()).toBe(generated);
  });

  it("uses product_url when affiliate_url is null — the case for every web-crawl listing today", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "https://www.senheng.com.my/product/widget" });

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target).not.toBeNull();
    expect(target?.destinationUrl.toString()).toBe("https://www.senheng.com.my/product/widget");
  });

  it("prefers affiliate_url over product_url when both are present", async () => {
    mockListingAndDeal({
      affiliate_url: "https://affiliate.example.com/track/widget",
      product_url: "https://www.senheng.com.my/product/widget",
    });

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target?.destinationUrl.toString()).toBe("https://affiliate.example.com/track/widget");
  });

  it("returns null when neither affiliate_url nor product_url is a safe redirect target", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "javascript:alert(1)" });

    expect(await resolveRedirectTarget(LISTING_ID)).toBeNull();
  });

  it("returns null for an inactive listing", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "https://www.senheng.com.my/product/widget", is_active: false });

    expect(await resolveRedirectTarget(LISTING_ID)).toBeNull();
  });

  it("carries the listing's marketplaceId through for analytics (affiliate_clicks) regardless of source", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "https://www.senheng.com.my/product/widget" });

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target?.marketplaceId).toBe("marketplace-1");
  });

  it("production-safety hardening (task section 3/6): two DIFFERENT listings under the same canonical product resolve to their OWN distinct affiliate_url — never a shared/cross-listing URL", async () => {
    mockListingAndDeal({ affiliate_url: "https://shopee-affiliate.example.com/a", product_url: "https://shopee.com.my/a" });
    const shopeeTarget = await resolveRedirectTarget(LISTING_ID);

    mockListingAndDeal({ affiliate_url: "https://lazada-affiliate.example.com/b", product_url: "https://lazada.com.my/b" });
    const lazadaTarget = await resolveRedirectTarget(LISTING_ID);

    expect(shopeeTarget?.destinationUrl.toString()).toBe("https://shopee-affiliate.example.com/a");
    expect(lazadaTarget?.destinationUrl.toString()).toBe("https://lazada-affiliate.example.com/b");
    expect(shopeeTarget?.destinationUrl.toString()).not.toBe(lazadaTarget?.destinationUrl.toString());
  });

  it("resolves dealId to the listing's currently active deal, so a website deal's clicks are attributed", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "https://www.senheng.com.my/product/widget" }, { id: "deal-1" });

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target?.dealId).toBe("deal-1");
  });

  it("resolves dealId to null when the listing has no currently active deal (e.g. still only a candidate)", async () => {
    mockListingAndDeal({ affiliate_url: null, product_url: "https://www.senheng.com.my/product/widget" }, null);

    const target = await resolveRedirectTarget(LISTING_ID);

    expect(target?.dealId).toBeNull();
  });
});
