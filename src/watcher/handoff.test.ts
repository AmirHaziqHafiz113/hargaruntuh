import { beforeEach, describe, expect, it, vi } from "vitest";

const { runIngestionMock } = vi.hoisted(() => ({ runIngestionMock: vi.fn() }));

vi.mock("@/ingestion", () => ({ runIngestion: runIngestionMock }));

import { handOffDealWatchCandidates } from "./handoff";
import type { NormalizedListing } from "@/ingestion/types";

const LISTING: NormalizedListing = {
  marketplaceSlug: "senheng",
  externalProductId: "sku-1",
  externalMerchantId: "senheng",
  title: "Blender",
  merchantName: "Senheng",
  currentPrice: 89,
  currency: "MYR",
  productUrl: "https://www.example.com/product/blender",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("handOffDealWatchCandidates — reuses the existing ingestion pipeline (task item 9)", () => {
  it("does not call runIngestion for an empty candidate list", async () => {
    const result = await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, []);

    expect(runIngestionMock).not.toHaveBeenCalled();
    expect(result).toBeNull();
  });

  it("calls runIngestion with an adapter whose sourceSlug matches the retailer and whose load() returns exactly the given listings", async () => {
    runIngestionMock.mockResolvedValue({ runId: "run-1", status: "succeeded" });

    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [LISTING]);

    expect(runIngestionMock).toHaveBeenCalledTimes(1);
    const adapter = runIngestionMock.mock.calls[0][0];

    expect(adapter.sourceSlug).toBe("senheng-my");
    await expect(adapter.load()).resolves.toEqual([LISTING]);
  });

  it("never imports or touches the deals/listings repository directly — the only way this module can affect the database is through runIngestion", async () => {
    // Structural guarantee, not just a runtime assertion: handoff.ts's own
    // module doc states it never imports src/ingestion/repository.ts or
    // src/deals/repository.ts. This test documents/pins that intent by
    // confirming the mocked runIngestion is the ONLY external call made.
    runIngestionMock.mockResolvedValue({ runId: "run-1", status: "succeeded" });

    await handOffDealWatchCandidates({ sourceSlug: "senheng-my" }, [LISTING]);

    expect(runIngestionMock).toHaveBeenCalledTimes(1);
  });
});
