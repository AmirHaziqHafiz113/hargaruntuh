import { describe, expect, it } from "vitest";

import { FREE_PLAN_ENVELOPE, PRE_SCOPE_RESERVED_REQUESTS } from "@/lib/observability/request-meter";

import {
  APIFY_INGEST_ITEM_REQUESTS_AFTER_IDENTITY,
  APIFY_INGEST_PER_ITEM_MANDATORY_REQUESTS,
  APIFY_INGEST_RUN_FINISH_REQUESTS,
  APIFY_VERIFICATION_FIXED_COST,
  APIFY_VERIFICATION_PRE_MARKET_COST,
  APIFY_VERIFICATION_TAIL_RESERVED_COST,
  apifyMandatoryRequestsAfterLoad,
} from "./apify-request-plan";

describe("apify request plan", () => {
  it("the fixed verification cost is the pre-market reads plus the mandatory tail", () => {
    expect(APIFY_VERIFICATION_FIXED_COST).toBe(APIFY_VERIFICATION_PRE_MARKET_COST + APIFY_VERIFICATION_TAIL_RESERVED_COST);
  });

  it("the reserve at the identity decision point is only what is still to come: this item's tail, later items in full, run finish, verification", () => {
    expect(apifyMandatoryRequestsAfterLoad(1)).toBe(APIFY_INGEST_ITEM_REQUESTS_AFTER_IDENTITY + APIFY_INGEST_RUN_FINISH_REQUESTS + APIFY_VERIFICATION_FIXED_COST);
    expect(apifyMandatoryRequestsAfterLoad(3)).toBe(2 * APIFY_INGEST_PER_ITEM_MANDATORY_REQUESTS + apifyMandatoryRequestsAfterLoad(1));
    expect(apifyMandatoryRequestsAfterLoad(0)).toBe(APIFY_INGEST_RUN_FINISH_REQUESTS + APIFY_VERIFICATION_FIXED_COST);
  });

  it("a one-product run's mandatory work fits the envelope with room for optional evidence and an identity check", () => {
    const adminAndBootstrap = 2 /* requireAdmin */ + 2 /* run-source */ + 4 /* ingestion setup */ + 4; /* guard read/reserve/finalize + Apify */
    const perItem = APIFY_INGEST_PER_ITEM_MANDATORY_REQUESTS;
    const mandatory = adminAndBootstrap + perItem + APIFY_INGEST_RUN_FINISH_REQUESTS + APIFY_VERIFICATION_FIXED_COST;
    const scopeLimit = FREE_PLAN_ENVELOPE - PRE_SCOPE_RESERVED_REQUESTS;

    expect(mandatory).toBeLessThanOrEqual(scopeLimit);
    expect(scopeLimit - mandatory).toBeGreaterThanOrEqual(4); // at least one identity check's worth of optional room
  });
});
