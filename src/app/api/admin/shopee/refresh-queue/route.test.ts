import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, claimShopeeRefreshJobsMock } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  claimShopeeRefreshJobsMock: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/shopee/refresh-queue", () => ({ claimShopeeRefreshJobs: claimShopeeRefreshJobsMock }));

import * as route from "./route";

function makeRequest(query = ""): NextRequest {
  return new NextRequest(`https://cheapskit.com/api/admin/shopee/refresh-queue${query}`, { method: "POST" });
}

beforeEach(() => {
  vi.clearAllMocks();
  requireAdminMock.mockResolvedValue({ id: "admin-1" });
  claimShopeeRefreshJobsMock.mockResolvedValue({ status: "ok", jobs: [] });
});

describe("POST /api/admin/shopee/refresh-queue (claims a batch — hardening: GET must never mutate)", () => {
  it("A: this route implements no GET handler at all — claiming can never happen via a cacheable/replayable GET", () => {
    expect((route as Record<string, unknown>).GET).toBeUndefined();
  });

  it("C: requires admin auth before doing anything else", async () => {
    requireAdminMock.mockRejectedValue(new Error("not authenticated"));

    await expect(route.POST(makeRequest())).rejects.toThrow("not authenticated");
    expect(claimShopeeRefreshJobsMock).not.toHaveBeenCalled();
  });

  it("B/D: defaults to EXTENSION_CLAIM_DEFAULT_BATCH (10) when no batchSize is given", async () => {
    await route.POST(makeRequest());

    expect(claimShopeeRefreshJobsMock).toHaveBeenCalledWith(10, expect.any(Date));
  });

  it("E: bounds an oversized requested batchSize to EXTENSION_CLAIM_MAX_BATCH (25)", async () => {
    await route.POST(makeRequest("?batchSize=9999"));

    expect(claimShopeeRefreshJobsMock).toHaveBeenCalledWith(25, expect.any(Date));
  });

  it("ignores a non-numeric batchSize and falls back to the default", async () => {
    await route.POST(makeRequest("?batchSize=not-a-number"));

    expect(claimShopeeRefreshJobsMock).toHaveBeenCalledWith(10, expect.any(Date));
  });

  it("returns a bounded, minimal batch — no affiliate secrets, no internal AI fields", async () => {
    claimShopeeRefreshJobsMock.mockResolvedValue({
      status: "ok",
      jobs: [
        {
          listingId: "listing-1",
          productUrl: "https://shopee.com.my/x",
          productName: "Widget",
          priority: "P1",
          reason: "ACTIVE_DEAL",
          lastObservedAt: "2026-09-01T00:00:00.000Z",
        },
      ],
    });

    const response = await route.POST(makeRequest());
    const body = await response.json();

    expect(body).toEqual({
      status: "ok",
      jobs: [
        {
          queueId: "listing-1",
          listingId: "listing-1",
          productUrl: "https://shopee.com.my/x",
          priority: "P1",
          reason: "ACTIVE_DEAL",
          lastObservedAt: "2026-09-01T00:00:00.000Z",
        },
      ],
    });

    const serialized = JSON.stringify(body);

    expect(serialized).not.toMatch(/supabase|secret|token|affiliate_click_id/i);
  });

  it("K: the response is marked non-cacheable (Cache-Control: no-store) — a claimed batch is never reused from a cache", async () => {
    const response = await route.POST(makeRequest());

    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("F: only returns jobs claimShopeeRefreshJobs actually reports as claimed — never fabricates or pads the batch", async () => {
    claimShopeeRefreshJobsMock.mockResolvedValue({ status: "ok", jobs: [] }); // e.g. every candidate lost the race to a concurrent claim

    const response = await route.POST(makeRequest("?batchSize=10"));
    const body = await response.json();

    expect(body).toEqual({ status: "ok", jobs: [] });
  });

  it("graceful degradation: a schema-missing claim result returns a structured 'unavailable' response, never an unexplained 5xx", async () => {
    claimShopeeRefreshJobsMock.mockResolvedValue({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", jobs: [] });

    const response = await route.POST(makeRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toEqual({ status: "unavailable", reason: "FEATURE_SCHEMA_MISSING", jobs: [] });
  });
});
