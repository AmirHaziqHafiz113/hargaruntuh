/**
 * SYNTHETIC TEST DATA — see product-offer-query.synthetic.ts's own doc for
 * what that means and how this may/may not be used.
 */

import type { ProductLookupResponseNode } from "../operations/product-lookup";

export const SYNTHETIC_PRODUCT_LOOKUP_RESPONSE: { data: { productLookup: ProductLookupResponseNode } } = {
  data: {
    productLookup: {
      itemId: "998877",
      shopId: "112233",
      productName: "Synthetic Wireless Earbuds",
      shopName: "Synthetic Test Store",
      price: "129.90",
      priceBeforeDiscount: "249.00",
      imageUrl: "https://example.invalid/synthetic-earbuds.jpg",
      offerLink: "https://s.example.invalid/synthetic-aff-abc123",
      productCatId: "electronics",
      ratingStar: "4.7",
      reviewCount: 1284,
    },
  },
};

/** Shopee genuinely has no such product — a clean "not found", not an error. */
export const SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_NOT_FOUND = {
  data: { productLookup: null },
};

/** Present but missing required fields — for malformed-response tests. */
export const SYNTHETIC_PRODUCT_LOOKUP_RESPONSE_MALFORMED = {
  data: { productLookup: { itemId: "998877" } },
};
