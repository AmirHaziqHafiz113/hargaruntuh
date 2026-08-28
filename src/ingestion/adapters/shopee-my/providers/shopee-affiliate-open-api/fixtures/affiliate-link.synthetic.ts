/**
 * SYNTHETIC TEST DATA — see product-offer-query.synthetic.ts's own doc for
 * what that means and how this may/may not be used.
 */

import type { GenerateAffiliateLinkResponse } from "../operations/affiliate-link";

export const SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE: { data: { generateShortLink: GenerateAffiliateLinkResponse } } = {
  data: {
    generateShortLink: {
      shortLink: "https://s.example.invalid/synthetic-short-link-xyz",
    },
  },
};

/** Missing the required `shortLink` field — for malformed-response tests. */
export const SYNTHETIC_GENERATE_AFFILIATE_LINK_RESPONSE_MALFORMED = {
  data: { generateShortLink: {} },
};
