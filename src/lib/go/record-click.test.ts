import { beforeEach, describe, expect, it, vi } from "vitest";

const { insertSpy } = vi.hoisted(() => ({ insertSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: { from: () => ({ insert: insertSpy }) },
}));

import { recordAffiliateClick } from "./record-click";

const INPUT = {
  listingId: "listing-1",
  marketplaceId: "marketplace-1",
  dealId: "deal-1",
  placement: null,
  campaign: null,
  referrer: null,
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recordAffiliateClick — never throws (task item 14, 'redirect continues even if analytics insert fails')", () => {
  it("resolves normally when the insert succeeds", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await expect(recordAffiliateClick(INPUT)).resolves.toBeUndefined();
  });

  it("resolves normally (does not throw or reject) when the insert itself fails", async () => {
    insertSpy.mockResolvedValue({ error: { message: "db unavailable" } });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(recordAffiliateClick(INPUT)).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("records deal_id when the click is attributed to an active website deal", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await recordAffiliateClick(INPUT);

    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ deal_id: "deal-1", marketplace_id: "marketplace-1" }));
  });

  it("records deal_id as null when the listing has no currently active deal", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await recordAffiliateClick({ ...INPUT, dealId: null });

    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ deal_id: null }));
  });
});

describe("recordAffiliateClick — new attribution/analytics fields (0027_affiliate_click_analytics.sql)", () => {
  it("A/G: records product_id, source, device_type, country_code, and visitor_hash when supplied", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await recordAffiliateClick({
      ...INPUT,
      productId: "product-1",
      source: "x",
      deviceType: "mobile",
      countryCode: "MY",
      visitorHash: "abc123",
    });

    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: "product-1",
        source: "x",
        device_type: "mobile",
        country_code: "MY",
        visitor_hash: "abc123",
      })
    );
  });

  it("defaults every new field to null when omitted — every EXISTING caller continues to work unchanged", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await recordAffiliateClick(INPUT);

    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        product_id: null,
        source: null,
        device_type: null,
        country_code: null,
        visitor_hash: null,
      })
    );
  });

  it("D: never receives or writes a raw IP address — no field on the insert payload could ever carry one (structural check on this module's own insert call)", async () => {
    insertSpy.mockResolvedValue({ error: null });

    await recordAffiliateClick({ ...INPUT, visitorHash: "abc123" });

    const payload = insertSpy.mock.calls[0][0] as Record<string, unknown>;

    expect(Object.keys(payload)).not.toContain("ip");
    expect(Object.keys(payload)).not.toContain("ip_address");
    expect(Object.values(payload)).not.toContain("203.0.113.42");
  });
});
