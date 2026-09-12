import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { claimShopeeRefreshQueueBatch } from "./claim-refresh-queue-batch";

const originalFetch = global.fetch;

beforeEach(() => {
  global.fetch = vi.fn();
});

afterEach(() => {
  global.fetch = originalFetch;
});

describe("claimShopeeRefreshQueueBatch (task: proves POST /api/admin/shopee/refresh-queue is actually consumed)", () => {
  it("I: calls POST /api/admin/shopee/refresh-queue with the requested batchSize, same-origin credentials, no-store cache", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({ jobs: [] }) });

    await claimShopeeRefreshQueueBatch(7);

    expect(global.fetch).toHaveBeenCalledWith("/api/admin/shopee/refresh-queue?batchSize=7", {
      method: "POST",
      credentials: "same-origin",
      cache: "no-store",
    });
  });

  it("returns {status:'ok', jobs} on success", async () => {
    const jobs = [{ queueId: "l1", listingId: "l1", productUrl: "https://shopee.com.my/x", priority: "P1", reason: "ACTIVE_DEAL", lastObservedAt: null }];

    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({ status: "ok", jobs }) });

    const result = await claimShopeeRefreshQueueBatch(10);

    expect(result).toEqual({ status: "ok", jobs });
  });

  it("returns {status:'unavailable', reason} for a graceful-degradation response — never treated as a network failure", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
      ok: true,
      json: async () => ({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", jobs: [] }),
    });

    const result = await claimShopeeRefreshQueueBatch(10);

    expect(result).toEqual({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING" });
  });

  it("returns {status:'request_failed'} on a non-ok response, never throws", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, json: async () => ({}) });

    await expect(claimShopeeRefreshQueueBatch(10)).resolves.toEqual({ status: "request_failed" });
  });

  it("returns {status:'request_failed'} when fetch itself throws", async () => {
    (global.fetch as ReturnType<typeof vi.fn>).mockRejectedValue(new Error("network down"));

    await expect(claimShopeeRefreshQueueBatch(10)).resolves.toEqual({ status: "request_failed" });
  });
});
