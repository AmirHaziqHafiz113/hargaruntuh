import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { mergeProducts } from "./merge-products";

const SURVIVOR_ID = "11111111-1111-1111-1111-111111111111";
const LOSER_ID = "22222222-2222-2222-2222-222222222222";

function selectStatusChain(rows: Array<{ id: string; status: string }>) {
  return { select: () => ({ in: async () => ({ data: rows, error: null }) }) };
}

function selectListingIdsChain(ids: string[]) {
  return { select: () => ({ eq: async () => ({ data: ids.map((id) => ({ id })), error: null }) }) };
}

function updateChain() {
  const chain: Record<string, unknown> = {
    update: vi.fn(() => chain),
    eq: vi.fn(() => chain),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("mergeProducts (task section 14: safe existing-product merge)", () => {
  it("T: re-parents listings/price_alerts/social_posts/affiliate_clicks from the loser to the survivor", async () => {
    fromSpy
      .mockReturnValueOnce(selectStatusChain([{ id: SURVIVOR_ID, status: "active" }, { id: LOSER_ID, status: "active" }]))
      .mockReturnValueOnce(selectListingIdsChain(["listing-1", "listing-2"]))
      .mockReturnValueOnce(updateChain()) // listings
      .mockReturnValueOnce(updateChain()) // price_alerts
      .mockReturnValueOnce(updateChain()) // social_posts
      .mockReturnValueOnce(updateChain()) // affiliate_clicks
      .mockReturnValueOnce(updateChain()); // archive

    const result = await mergeProducts(SURVIVOR_ID, LOSER_ID);

    expect(result).toEqual({ status: "ok", survivorId: SURVIVOR_ID, archivedId: LOSER_ID, reparentedListings: 2 });
    expect(fromSpy).toHaveBeenCalledWith("listings");
    expect(fromSpy).toHaveBeenCalledWith("price_alerts");
    expect(fromSpy).toHaveBeenCalledWith("social_posts");
    expect(fromSpy).toHaveBeenCalledWith("affiliate_clicks");
    expect(fromSpy).toHaveBeenCalledWith("products");
  });

  it("U: archives the loser (status='archived'), never hard-deletes", async () => {
    fromSpy
      .mockReturnValueOnce(selectStatusChain([{ id: SURVIVOR_ID, status: "active" }, { id: LOSER_ID, status: "active" }]))
      .mockReturnValueOnce(selectListingIdsChain([]));

    const archiveChain: Record<string, unknown> = {
      update: vi.fn((payload: Record<string, unknown>) => {
        expect(payload.status).toBe("archived");

        return archiveChain;
      }),
      eq: vi.fn(() => archiveChain),
      then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
    };

    fromSpy
      .mockReturnValueOnce(updateChain())
      .mockReturnValueOnce(updateChain())
      .mockReturnValueOnce(updateChain())
      .mockReturnValueOnce(updateChain())
      .mockReturnValueOnce(archiveChain);

    const result = await mergeProducts(SURVIVOR_ID, LOSER_ID);

    expect(result.status).toBe("ok");
  });

  it("stops before merging when one side is already archived, rather than corrupting data", async () => {
    fromSpy.mockReturnValueOnce(selectStatusChain([{ id: SURVIVOR_ID, status: "active" }, { id: LOSER_ID, status: "archived" }]));

    const result = await mergeProducts(SURVIVOR_ID, LOSER_ID);

    expect(result.status).toBe("conflict");
  });

  it("stops when the survivor and loser are the same id", async () => {
    const result = await mergeProducts(SURVIVOR_ID, SURVIVOR_ID);

    expect(result.status).toBe("conflict");
    expect(fromSpy).not.toHaveBeenCalled();
  });

  it("stops when either product does not exist", async () => {
    fromSpy.mockReturnValueOnce(selectStatusChain([{ id: SURVIVOR_ID, status: "active" }]));

    const result = await mergeProducts(SURVIVOR_ID, LOSER_ID);

    expect(result.status).toBe("conflict");
  });
});
