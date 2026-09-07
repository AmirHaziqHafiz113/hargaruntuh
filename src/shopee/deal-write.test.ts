import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/deals/repository", () => ({ findExistingDeal: vi.fn() }));

import { expireManualShopeeDeal, loadExistingShopeeDealSnapshot, upsertManualShopeeDeal } from "./deal-write";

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
    });
  });

  it("returns the deal's stored prices when one exists", async () => {
    fromSpy
      .mockReturnValueOnce(makeChain({ data: { id: "listing-1" }, error: null }))
      .mockReturnValueOnce(
        makeChain({
          data: { id: "deal-1", status: "active", management_source: "manual", current_price: 100, reference_price: 150 },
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
    const updateChain = makeChain({ error: null });

    fromSpy.mockReturnValueOnce(updateChain);

    const result = await upsertManualShopeeDeal(baseInput, {
      id: "deal-existing",
      status: "candidate",
      startsAt: new Date().toISOString(),
      managementSource: "automated",
    });

    expect(result).toEqual({ dealId: "deal-existing", alreadyExisted: true });
    expect(updateChain.updatePayload).toMatchObject({ status: "active", management_source: "manual", score: 85 });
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
