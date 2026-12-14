import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/deals/repository", () => ({ findExistingDeal: vi.fn() }));

import {
  expireManualShopeeDeal,
  loadExistingShopeeDealSnapshot,
  touchShopeeDealVerifiedAt,
  touchShopeeMarketRefreshAttempt,
  upsertManualShopeeDeal,
} from "./deal-write";

interface Chain {
  select: (...args: unknown[]) => Chain;
  eq: (...args: unknown[]) => Chain;
  in: (...args: unknown[]) => Chain;
  order: (...args: unknown[]) => Chain;
  limit: (...args: unknown[]) => Chain;
  insert: (...args: unknown[]) => Chain;
  update: (...args: unknown[]) => Chain;
  maybeSingle: () => Promise<unknown>;
  single: () => Promise<unknown>;
  then: (resolve: (value: unknown) => void) => void;
  insertPayload: unknown;
  updatePayload: unknown;
}

function makeChain(finalResult: { data?: unknown; error: unknown }): Chain {
  const chain = {
    select: () => chain,
    eq: () => chain,
    in: () => chain,
    order: () => chain,
    limit: () => chain,
    insert: (payload: unknown) => {
      chain.insertPayload = payload;

      return chain;
    },
    update: (payload: unknown) => {
      chain.updatePayload = payload;

      return chain;
    },
    maybeSingle: () => Promise.resolve(finalResult),
    single: () => Promise.resolve(finalResult),
    then: (resolve: (value: unknown) => void) => resolve(finalResult),
    insertPayload: undefined as unknown,
    updatePayload: undefined as unknown,
  };

  return chain;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadExistingShopeeDealSnapshot", () => {
  it("returns null when the listing has never been observed", async () => {
    fromSpy.mockReturnValueOnce(makeChain({ data: null, error: null }));

    const result = await loadExistingShopeeDealSnapshot("mkt-1", "456", "default");

    expect(result).toBeNull();
  });

  it("returns the listing id with no deal fields when no deal exists yet", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: { id: "listing-1" }, error: null }))
      .mockReturnValueOnce(makeChain({ data: null, error: null }));

    const result = await loadExistingShopeeDealSnapshot("mkt-1", "456", "default");

    expect(result).toEqual({
      listingId: "listing-1",
      dealId: null,
      dealStatus: null,
      managementSource: null,
      currentPrice: null,
      referencePrice: null,
      discountPercent: null,
      savingsAmount: null,
      reason: null,
    });
  });

  it("returns the deal's stored prices when one exists", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: { id: "listing-1" }, error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: {
            id: "deal-1",
            status: "active",
            management_source: "manual",
            current_price: 100,
            reference_price: 150,
            discount_percent: 33.3,
            savings_amount: 50,
            reason: { aiJudge: { verdict: "STRONG_DEAL", score: 90, reason: "ok" } },
          },
          error: null,
        })
      );

    const result = await loadExistingShopeeDealSnapshot("mkt-1", "456", "default");

    expect(result).toEqual({
      listingId: "listing-1",
      dealId: "deal-1",
      dealStatus: "active",
      managementSource: "manual",
      currentPrice: 100,
      referencePrice: 150,
      discountPercent: 33.3,
      savingsAmount: 50,
      reason: { aiJudge: { verdict: "STRONG_DEAL", score: 90, reason: "ok" } },
    });
  });
});

describe("upsertManualShopeeDeal", () => {
  const baseInput = {
    listingId: "listing-1",
    currentPrice: 100,
    referencePrice: 150,
    savingsAmount: 50,
    discountPercent: 33.33,
    evidenceType: "RETAILER_REFERENCE" as const,
    marketEvidenceType: "RETAILER_REFERENCE" as const,
    eventType: "NEW_DEAL" as const,
    aiVerdict: "STRONG_DEAL",
    aiScore: 85,
    aiReason: "Meaningful discount.",
  };

  it("inserts a brand-new deal as management_source 'manual', status 'active'", async () => {
    const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

    fromSpy.mockReturnValueOnce(insertChain);

    const result = await upsertManualShopeeDeal(baseInput, null);

    expect(result).toEqual({ dealId: "deal-new", alreadyExisted: false });
    expect(insertChain.insertPayload).toMatchObject({
      listing_id: "listing-1",
      status: "active",
      management_source: "manual",
      score: 85,
      current_price: 100,
      reference_price: 150,
    });
  });

  it("inserts as management_source 'automated' with reason.source 'shopee-apify' when the Apify path owns the deal", async () => {
    const insertChain = makeChain({ data: { id: "deal-auto" }, error: null });

    fromSpy.mockReturnValueOnce(insertChain);

    await upsertManualShopeeDeal({ ...baseInput, managementSource: "automated" }, null);

    expect(insertChain.insertPayload).toMatchObject({ status: "active", management_source: "automated", reason: expect.objectContaining({ source: "shopee-apify" }) });
  });

  it("keeps reason.source 'shopee-manual-affiliate' for the default manual path", async () => {
    const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

    fromSpy.mockReturnValueOnce(insertChain);

    await upsertManualShopeeDeal(baseInput, null);

    expect(insertChain.insertPayload).toMatchObject({ reason: expect.objectContaining({ source: "shopee-manual-affiliate" }) });
  });

  it("stores marketBenchmark in the deal's reason JSONB when the market-aware judge ran with real observations", async () => {
    const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

    fromSpy.mockReturnValueOnce(insertChain);

    const marketBenchmark = {
      officialRrp: null,
      officialRrpUrl: null,
      medianRetailPrice: 259,
      lowestRetailPrice: 239,
      retailerCount: 3,
      confidence: "HIGH",
      observations: [
        { merchantName: "Retailer A", url: "https://retailer.my/a", price: 239, observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
      ],
    };

    await upsertManualShopeeDeal({ ...baseInput, marketBenchmark }, null);

    expect((insertChain.insertPayload as { reason: { marketBenchmark: unknown } }).reason.marketBenchmark).toEqual(marketBenchmark);
  });

  it("omits marketBenchmark from reason entirely when it was not supplied (INSUFFICIENT_EVIDENCE case)", async () => {
    const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

    fromSpy.mockReturnValueOnce(insertChain);

    await upsertManualShopeeDeal(baseInput, null);

    expect((insertChain.insertPayload as { reason: Record<string, unknown> }).reason).not.toHaveProperty("marketBenchmark");
  });

  it("takes over an existing (even automated) deal, forcing management_source to 'manual'", async () => {
    // No fresh marketBenchmark in baseInput + an existing deal -> the
    // preservation read (see marketBenchmarkVerifiedAt tests below) fires
    // first, then the actual update.
    const readChain = makeChain({ data: { reason: {} }, error: null });
    const updateChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(updateChain);

    const result = await upsertManualShopeeDeal(baseInput, {
      id: "deal-existing",
      status: "candidate",
      startsAt: new Date().toISOString(),
      managementSource: "automated",
    });

    expect(result).toEqual({ dealId: "deal-existing", alreadyExisted: true });
    expect(updateChain.updatePayload).toMatchObject({ status: "active", management_source: "manual", score: 85 });
  });

  // Production semantic fix: "Separate SHOPEE/DEAL LAST EVALUATED from
  // MARKET BENCHMARK LAST VERIFIED."
  describe("marketBenchmarkVerifiedAt", () => {
    const marketBenchmark = {
      officialRrp: null,
      officialRrpUrl: null,
      medianRetailPrice: 259,
      lowestRetailPrice: 239,
      retailerCount: 3,
      confidence: "HIGH",
      observations: [
        { merchantName: "Retailer A", url: "https://retailer.my/a", price: 239, observedAt: "2026-01-01T00:00:00.000Z", identityConfidence: "HIGH" },
      ],
    };

    it("A: sets marketBenchmarkVerifiedAt alongside a fresh marketBenchmark, on a brand-new insert", async () => {
      const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

      fromSpy.mockReturnValueOnce(insertChain);

      await upsertManualShopeeDeal({ ...baseInput, marketBenchmark }, null);

      const reason = (insertChain.insertPayload as { reason: Record<string, unknown> }).reason;

      expect(reason.marketBenchmarkVerifiedAt).toEqual(expect.any(String));
    });

    it("B: sets marketBenchmarkVerifiedAt to NOW when an existing deal gets a fresh marketBenchmark this call", async () => {
      const updateChain = makeChain({ error: null });

      fromSpy.mockReturnValueOnce(updateChain);

      await upsertManualShopeeDeal(
        { ...baseInput, marketBenchmark },
        { id: "deal-existing", status: "active", startsAt: new Date().toISOString(), managementSource: "manual" }
      );

      const reason = (updateChain.updatePayload as { reason: Record<string, unknown> }).reason;

      expect(reason.marketBenchmarkVerifiedAt).toEqual(expect.any(String));
      // Only ONE fromSpy call — fresh evidence means no preservation read is needed.
      expect(fromSpy).toHaveBeenCalledTimes(1);
    });

    it("C: never sets marketBenchmarkVerifiedAt on a brand-new insert with no marketBenchmark at all", async () => {
      const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

      fromSpy.mockReturnValueOnce(insertChain);

      await upsertManualShopeeDeal(baseInput, null);

      expect((insertChain.insertPayload as { reason: Record<string, unknown> }).reason).not.toHaveProperty("marketBenchmarkVerifiedAt");
    });

    it("D: PRESERVES a previously-verified marketBenchmarkVerifiedAt when this call has no fresh marketBenchmark (task section 5: 'Tavily/network fails -> verifiedAt remains unchanged')", async () => {
      const readChain = makeChain({
        data: { reason: { marketBenchmark: { medianRetailPrice: 519 }, marketBenchmarkVerifiedAt: "2026-09-06T10:00:00.000Z" } },
        error: null,
      });
      const updateChain = makeChain({ error: null });

      fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(updateChain);

      // This call has NO marketBenchmark (e.g. Tavily failed and the deal
      // fell back to RETAILER_REFERENCE for an unrelated Shopee price
      // change) — the OLD verified date must survive, not be erased.
      await upsertManualShopeeDeal(
        baseInput,
        { id: "deal-existing", status: "active", startsAt: new Date().toISOString(), managementSource: "manual" }
      );

      const reason = (updateChain.updatePayload as { reason: Record<string, unknown> }).reason;

      expect(reason.marketBenchmarkVerifiedAt).toBe("2026-09-06T10:00:00.000Z");
      expect(reason).not.toHaveProperty("marketBenchmark");
    });

    it("E: no preservation read at all for a brand-new insert (nothing could exist to preserve)", async () => {
      const insertChain = makeChain({ data: { id: "deal-new" }, error: null });

      fromSpy.mockReturnValueOnce(insertChain);

      await upsertManualShopeeDeal(baseInput, null);

      expect(fromSpy).toHaveBeenCalledTimes(1);
    });
  });
});

describe("expireManualShopeeDeal", () => {
  it("sets status 'expired' and stamps expires_at on a manual deal (unlike expireDeal, which refuses manual rows)", async () => {
    const updateChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(updateChain);

    await expireManualShopeeDeal("deal-1");

    expect(updateChain.updatePayload).toMatchObject({ status: "expired" });
    expect((updateChain.updatePayload as { expires_at: string }).expires_at).toEqual(expect.any(String));
  });

  it("throws when the update fails", async () => {
    fromSpy.mockReturnValueOnce(makeChain({ error: { message: "db down" } }));

    await expect(expireManualShopeeDeal("deal-1")).rejects.toThrow("db down");
  });
});

describe("touchShopeeDealVerifiedAt — task section 7 A: cheap Shopee recheck must never touch marketBenchmarkVerifiedAt", () => {
  it("A: writes ONLY last_evaluated_at/updated_at — never reads or writes `reason` at all", async () => {
    const updateChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(updateChain);

    await touchShopeeDealVerifiedAt("deal-1");

    // Exactly one DB call — no preservation read like upsertManualShopeeDeal
    // has, because this function never touches `reason` in the first place.
    expect(fromSpy).toHaveBeenCalledTimes(1);
    expect(updateChain.updatePayload).toEqual({ last_evaluated_at: expect.any(String), updated_at: expect.any(String) });
    expect(updateChain.updatePayload).not.toHaveProperty("reason");
  });
});

describe("touchShopeeMarketRefreshAttempt", () => {
  it("merges marketBenchmarkRefreshAttemptedAt into the EXISTING reason, without dropping any other field", async () => {
    const readChain = makeChain({
      data: { reason: { algorithmVersion: 1, aiJudge: { verdict: "STRONG_DEAL", score: 85, judgedAt: "2026-01-01T00:00:00.000Z" } } },
      error: null,
    });
    const writeChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

    await touchShopeeMarketRefreshAttempt("deal-1");

    const payload = writeChain.updatePayload as { reason: Record<string, unknown>; last_evaluated_at: string; updated_at: string };

    expect(payload.reason.algorithmVersion).toBe(1);
    expect(payload.reason.aiJudge).toEqual({ verdict: "STRONG_DEAL", score: 85, judgedAt: "2026-01-01T00:00:00.000Z" });
    expect(payload.reason.marketBenchmarkRefreshAttemptedAt).toEqual(expect.any(String));
    expect(payload.last_evaluated_at).toEqual(expect.any(String));
  });

  it("never touches status, score, or any factual price column", async () => {
    const readChain = makeChain({ data: { reason: {} }, error: null });
    const writeChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

    await touchShopeeMarketRefreshAttempt("deal-1");

    const payload = writeChain.updatePayload as Record<string, unknown>;

    expect(payload).not.toHaveProperty("status");
    expect(payload).not.toHaveProperty("score");
    expect(payload).not.toHaveProperty("current_price");
    expect(payload).not.toHaveProperty("reference_price");
  });

  it("survives a deal with no existing reason at all (defensive, should not happen in practice)", async () => {
    const readChain = makeChain({ data: { reason: null }, error: null });
    const writeChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(writeChain);

    await expect(touchShopeeMarketRefreshAttempt("deal-1")).resolves.toBeUndefined();

    const payload = writeChain.updatePayload as { reason: Record<string, unknown> };

    expect(payload.reason.marketBenchmarkRefreshAttemptedAt).toEqual(expect.any(String));
  });

  it("throws when the read fails", async () => {
    fromSpy.mockReturnValueOnce(makeChain({ error: { message: "read failed" } }));

    await expect(touchShopeeMarketRefreshAttempt("deal-1")).rejects.toThrow("read failed");
  });

  it("throws when the write fails", async () => {
    const readChain = makeChain({ data: { reason: {} }, error: null });

    fromSpy.mockReturnValueOnce(readChain).mockReturnValueOnce(makeChain({ error: { message: "write failed" } }));

    await expect(touchShopeeMarketRefreshAttempt("deal-1")).rejects.toThrow("write failed");
  });
});
