import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, findCandidatesMock, resolveIdentityMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  findCandidatesMock: vi.fn(),
  resolveIdentityMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/catalog/product-identity/candidates", () => ({ findCanonicalProductCandidates: findCandidatesMock }));
vi.mock("@/catalog/product-identity/resolve-canonical-product-identity", async () => {
  const actual = await vi.importActual<typeof import("@/catalog/product-identity/resolve-canonical-product-identity")>(
    "@/catalog/product-identity/resolve-canonical-product-identity"
  );

  return { ...actual, resolveCanonicalProductIdentity: resolveIdentityMock };
});

import { persistListing } from "./repository";
import type { ValidatedListing } from "./types";

const MARKETPLACE_A = "11111111-1111-1111-1111-111111111111";
const MARKETPLACE_B = "22222222-2222-2222-2222-222222222222";
const MERCHANT_ID = "33333333-3333-3333-3333-333333333333";

function listing(overrides: Partial<ValidatedListing> = {}): ValidatedListing {
  return {
    marketplaceSlug: "shopee",
    externalProductId: "ext-1",
    externalVariantId: "default",
    title: "Razer Barracuda X",
    externalMerchantId: "merchant-ext-1",
    merchantName: "Some Seller",
    brand: "Razer",
    currentPrice: 199,
    currency: "MYR",
    productUrl: "https://example.com/p/1",
    ...overrides,
  };
}

/** No existing listing found for this identity triple (selectListing -> null). */
function noExistingListingChain() {
  return { select: () => ({ eq: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }) }) }) };
}

/** No same-marketplace sibling (findSiblingProductId -> []). */
function noSiblingChain() {
  return { select: () => ({ eq: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }) }) };
}

function insertListingChain(id: string) {
  return { insert: () => ({ select: () => ({ single: async () => ({ data: { id }, error: null }) }) }) };
}

beforeEach(() => {
  vi.clearAllMocks();
  findCandidatesMock.mockResolvedValue([]);
});

describe("persistListing — Universal Canonical Product Identity integration (task section 10)", () => {
  it("V: attaches a new listing to an existing product when the resolver returns HIGH_CONFIDENCE_MATCH — no products insert happens", async () => {
    resolveIdentityMock.mockResolvedValue({
      result: "HIGH_CONFIDENCE_MATCH",
      matchedProductId: "existing-product-1",
      confidence: "HIGH",
      basis: "brand_model_exact",
      conflicts: [],
      candidateCount: 1,
      normalized: { brand: "razer", modelTokens: [], variantTokens: [], packQuantity: null, generation: null, normalizedModel: "" },
    });

    fromSpy
      .mockReturnValueOnce(noExistingListingChain()) // selectListing
      .mockReturnValueOnce(noSiblingChain()) // findSiblingProductId
      .mockReturnValueOnce(insertListingChain("new-listing-id")); // listings insert

    const result = await persistListing(listing(), { marketplaceId: MARKETPLACE_B, merchantId: MERCHANT_ID, categoryId: null });

    expect(result.listingId).toBe("new-listing-id");
    expect(fromSpy).not.toHaveBeenCalledWith("products");

    const listingsInsertCall = fromSpy.mock.calls.find(([table]) => table === "listings");

    expect(listingsInsertCall).toBeDefined();
  });

  it("creates a new product when the resolver returns NO_MATCH", async () => {
    resolveIdentityMock.mockResolvedValue({
      result: "NO_MATCH",
      matchedProductId: null,
      confidence: "NONE",
      basis: "no_candidates",
      conflicts: [],
      candidateCount: 0,
      normalized: { brand: "razer", modelTokens: [], variantTokens: [], packQuantity: null, generation: null, normalizedModel: "" },
    });

    fromSpy
      .mockReturnValueOnce(noExistingListingChain())
      .mockReturnValueOnce(noSiblingChain())
      .mockReturnValueOnce({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "new-product-id" }, error: null }) }) }) })
      .mockReturnValueOnce(insertListingChain("new-listing-id"));

    const result = await persistListing(listing(), { marketplaceId: MARKETPLACE_A, merchantId: MERCHANT_ID, categoryId: null });

    expect(result.listingId).toBe("new-listing-id");
    expect(fromSpy).toHaveBeenCalledWith("products");
  });

  it("never merges on AMBIGUOUS — creates a new product instead (prefer false negative)", async () => {
    resolveIdentityMock.mockResolvedValue({
      result: "AMBIGUOUS",
      matchedProductId: null,
      confidence: "MEDIUM",
      basis: "ambiguous_candidates",
      conflicts: [],
      candidateCount: 1,
      normalized: { brand: null, modelTokens: [], variantTokens: [], packQuantity: null, generation: null, normalizedModel: "" },
    });

    fromSpy
      .mockReturnValueOnce(noExistingListingChain())
      .mockReturnValueOnce(noSiblingChain())
      .mockReturnValueOnce({ insert: () => ({ select: () => ({ single: async () => ({ data: { id: "new-product-id" }, error: null }) }) }) })
      .mockReturnValueOnce(insertListingChain("new-listing-id"));

    await persistListing(listing(), { marketplaceId: MARKETPLACE_A, merchantId: MERCHANT_ID, categoryId: null });

    expect(fromSpy).toHaveBeenCalledWith("products");
  });
});
