import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/go/click-policy", () => ({ shouldRecordAffiliateClick: vi.fn() }));
vi.mock("@/lib/go/record-click", () => ({ recordAffiliateClick: vi.fn() }));
vi.mock("@/lib/go/resolve-listing", () => ({ resolveRedirectTarget: vi.fn() }));

import { shouldRecordAffiliateClick } from "@/lib/go/click-policy";
import { recordAffiliateClick } from "@/lib/go/record-click";
import { resolveRedirectTarget } from "@/lib/go/resolve-listing";

import { GET } from "./route";

const LISTING_ID = "123e4567-e89b-12d3-a456-426614174000";

const TARGET = {
  listingId: LISTING_ID,
  marketplaceId: "00000000-0000-0000-0000-000000000001",
  destinationUrl: new URL("https://shopee.com.my/some-product"),
  dealId: null,
};

function makeRequest(): NextRequest {
  return new NextRequest(`https://cheapskit.com/go/${LISTING_ID}`);
}

function makeContext() {
  return { params: Promise.resolve({ listingId: LISTING_ID }) };
}

describe("GET /go/[listingId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("redirects (307) and records a click when tracking is allowed", async () => {
    vi.mocked(resolveRedirectTarget).mockResolvedValue(TARGET);
    vi.mocked(shouldRecordAffiliateClick).mockResolvedValue(true);

    const response = await GET(makeRequest(), makeContext());

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(TARGET.destinationUrl.toString());
    expect(recordAffiliateClick).toHaveBeenCalledTimes(1);
  });

  it("still redirects when click tracking is denied by the policy — the row is simply not written", async () => {
    vi.mocked(resolveRedirectTarget).mockResolvedValue(TARGET);
    vi.mocked(shouldRecordAffiliateClick).mockResolvedValue(false);

    const response = await GET(makeRequest(), makeContext());

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(TARGET.destinationUrl.toString());
    expect(recordAffiliateClick).not.toHaveBeenCalled();
  });

  it("still redirects when shouldRecordAffiliateClick itself throws/rejects (defense-in-depth on top of its own never-throws contract)", async () => {
    vi.mocked(resolveRedirectTarget).mockResolvedValue(TARGET);
    vi.mocked(shouldRecordAffiliateClick).mockRejectedValue(new Error("limiter unavailable"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET(makeRequest(), makeContext());

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(TARGET.destinationUrl.toString());
    // Defaults to recording (fail open) when the policy check itself blew up.
    expect(recordAffiliateClick).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });

  it("returns 404 for a listing id that fails UUID format validation, without calling resolveRedirectTarget", async () => {
    const badContext = { params: Promise.resolve({ listingId: "not-a-uuid" }) };

    const response = await GET(new NextRequest("https://cheapskit.com/go/not-a-uuid"), badContext);

    expect(response.status).toBe(404);
    expect(resolveRedirectTarget).not.toHaveBeenCalled();
  });

  it("returns 404 when the listing does not resolve to a redirect target", async () => {
    vi.mocked(resolveRedirectTarget).mockResolvedValue(null);

    const response = await GET(makeRequest(), makeContext());

    expect(response.status).toBe(404);
    expect(shouldRecordAffiliateClick).not.toHaveBeenCalled();
  });
});
