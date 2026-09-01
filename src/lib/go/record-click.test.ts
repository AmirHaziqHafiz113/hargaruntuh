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
