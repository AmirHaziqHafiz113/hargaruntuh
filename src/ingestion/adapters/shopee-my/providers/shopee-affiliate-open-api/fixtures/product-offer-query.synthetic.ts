/**
 * SYNTHETIC TEST DATA — not a real Shopee Affiliate Open API response, not
 * a claim about the confirmed Malaysia schema. Shaped only to match this
 * codebase's own PROVISIONAL ProductOfferQueryResponse type
 * (../operations/product-offer-query.ts). Used exclusively by this
 * directory's own tests (operations/product-offer-query.test.ts,
 * mapping.test.ts, provider.test.ts) — never used to make, or claim to
 * represent, a real network call.
 */

import type { ProductOfferQueryResponse } from "../operations/product-offer-query";

export const SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE: { data: { productOfferQuery: ProductOfferQueryResponse } } = {
  data: {
    productOfferQuery: {
      nodes: [
        {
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
        {
          itemId: "998878",
          shopId: "112233",
          productName: "Synthetic Phone Case",
          shopName: "Synthetic Test Store",
          price: 15,
        },
      ],
      pageInfo: { hasNextPage: false, nextCursor: null },
    },
  },
};

/** Same shape, but `nodes` is missing entirely — for malformed-response tests. */
export const SYNTHETIC_PRODUCT_OFFER_QUERY_RESPONSE_MALFORMED = {
  data: {
    productOfferQuery: {
      pageInfo: { hasNextPage: false, nextCursor: null },
    },
  },
};
