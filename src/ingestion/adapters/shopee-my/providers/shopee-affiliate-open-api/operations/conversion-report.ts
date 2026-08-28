/**
 * Conversion-reporting boundary — TYPES/INTERFACES ONLY, deliberately
 * narrower than the other three operations in this directory (see the task
 * this shipped under, section 7: "Create types/interfaces only for
 * future"). No analytics UI, no persistence, no aggregation logic exists
 * here or anywhere else in this task's changes.
 *
 * Fields are limited to exactly what the task named — conversion/order id,
 * purchase time, commission, order value (only when actually provided),
 * validation status — plus the minimum identity needed to say WHICH
 * product/listing a conversion is about (itemId/shopId), the same natural
 * key every other operation in this directory already uses. Nothing else
 * is invented: no customer data, no attribution/campaign breakdown, no
 * category, no derived metrics.
 */

import type { GraphQlClientResult, GraphQlEndpointConfig, GraphQlRequestHeaders } from "../graphql-client";
import { executeGraphQlRequest } from "../graphql-client";

/**
 * PROVISIONAL. `validationStatus` is kept as a plain string rather than a
 * fabricated enum — Shopee's own set of possible values is not confirmed,
 * and inventing one (e.g. guessing "APPROVED" | "REJECTED" | "PENDING") is
 * exactly the kind of unconfirmed-field-as-fact the task warns against. A
 * caller that needs to branch on specific values should do so once the
 * real set is documented.
 */
export interface ConversionRecord {
  /** Shopee's own conversion/order identifier. */
  conversionId: string;
  itemId: string;
  shopId: string;
  /** ISO 8601 — when the purchase occurred, per Shopee's report. */
  purchaseTime: string;
  /** MYR amount and currency, as Shopee's report states them — never recomputed. */
  commission: { amount: unknown; currency: string };
  /** Present only when Shopee's response actually includes an order value for this conversion — never backfilled or estimated. */
  orderValue?: { amount: unknown; currency: string };
  /** Raw status string from Shopee's response — see this module's own doc on why this isn't a fabricated enum. */
  validationStatus: string;
}

/** Our own domain input for a reporting query — a date range plus pagination, the minimum a "list conversions" query needs. Field names are ours, not a Shopee schema claim. */
export interface ConversionReportQueryInput {
  /** ISO 8601 date/time bounds — both required so a caller never accidentally requests an unbounded report. */
  fromDate: string;
  toDate: string;
  cursor?: string;
  limit?: number;
}

export interface ConversionReportQueryResponse {
  records: ConversionRecord[];
  pageInfo: { hasNextPage: boolean; nextCursor: string | null };
}

/** PROVISIONAL — operation name and field selection are placeholders pending Shopee's confirmed schema; see this module's own doc. */
const CONVERSION_REPORT_DOCUMENT = `
  query ConversionReport($input: ConversionReportInput!) {
    conversionReport(input: $input) {
      records {
        conversionId
        itemId
        shopId
        purchaseTime
        commission {
          amount
          currency
        }
        orderValue {
          amount
          currency
        }
        validationStatus
      }
      pageInfo {
        hasNextPage
        nextCursor
      }
    }
  }
`;

interface ConversionReportEnvelope {
  conversionReport: ConversionReportQueryResponse | null;
}

function isValidResponse(payload: ConversionReportQueryResponse | null): payload is ConversionReportQueryResponse {
  return payload !== null && typeof payload === "object" && Array.isArray(payload.records) && typeof payload.pageInfo === "object";
}

/**
 * The minimal query boundary — deliberately thin (no retry loop, no
 * pagination-following, no persistence) since this task scopes conversion
 * reporting to types/interfaces, not a working analytics pipeline. Exists
 * so the boundary is at least callable/testable against the provisional
 * shape above, matching the other three operations' shape for consistency.
 */
export async function queryConversionReport(
  config: GraphQlEndpointConfig,
  headers: GraphQlRequestHeaders | ((serializedBody: string) => GraphQlRequestHeaders),
  input: ConversionReportQueryInput
): Promise<GraphQlClientResult<ConversionReportQueryResponse>> {
  const buildHeaders = typeof headers === "function" ? headers : () => headers;

  const result = await executeGraphQlRequest<ConversionReportEnvelope>(
    config,
    { query: CONVERSION_REPORT_DOCUMENT, variables: { input }, operationName: "ConversionReport" },
    buildHeaders
  );

  if (!result.ok) {
    return result;
  }

  const payload = result.data.conversionReport;

  if (!isValidResponse(payload)) {
    return {
      ok: false,
      error: { kind: "invalid_response", message: "conversionReport response missing `records`/`pageInfo`", retryable: false },
    };
  }

  return { ok: true, data: payload };
}
