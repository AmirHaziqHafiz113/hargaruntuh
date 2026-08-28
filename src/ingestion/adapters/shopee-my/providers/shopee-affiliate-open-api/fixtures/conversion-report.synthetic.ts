/**
 * SYNTHETIC TEST DATA — see product-offer-query.synthetic.ts's own doc for
 * what that means and how this may/may not be used.
 */

import type { ConversionReportQueryResponse } from "../operations/conversion-report";

export const SYNTHETIC_CONVERSION_REPORT_RESPONSE: { data: { conversionReport: ConversionReportQueryResponse } } = {
  data: {
    conversionReport: {
      records: [
        {
          conversionId: "synthetic-conv-001",
          itemId: "998877",
          shopId: "112233",
          purchaseTime: "2026-08-20T03:15:00.000Z",
          commission: { amount: "5.20", currency: "MYR" },
          orderValue: { amount: "129.90", currency: "MYR" },
          validationStatus: "SYNTHETIC_VALID",
        },
        {
          // No orderValue on this one — exercises the "only when actually provided" case.
          conversionId: "synthetic-conv-002",
          itemId: "998878",
          shopId: "112233",
          purchaseTime: "2026-08-21T09:40:00.000Z",
          commission: { amount: "0.60", currency: "MYR" },
          validationStatus: "SYNTHETIC_PENDING",
        },
      ],
      pageInfo: { hasNextPage: false, nextCursor: null },
    },
  },
};

/** `records` missing entirely — for malformed-response tests. */
export const SYNTHETIC_CONVERSION_REPORT_RESPONSE_MALFORMED = {
  data: { conversionReport: { pageInfo: { hasNextPage: false, nextCursor: null } } },
};
