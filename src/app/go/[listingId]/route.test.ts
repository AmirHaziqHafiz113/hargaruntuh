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
  productId: "00000000-0000-0000-0000-000000000099",
};

function makeRequest(pathAndQuery = "", init?: ConstructorParameters<typeof NextRequest>[1]): NextRequest {
  return new NextRequest(`https://cheapskit.com/go/${LISTING_ID}${pathAndQuery}`, init);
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

describe("GET /go/[listingId] — click analytics attribution (Affiliate Click Analytics feature)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(resolveRedirectTarget).mockResolvedValue(TARGET);
    vi.mocked(shouldRecordAffiliateClick).mockResolvedValue(true);
  });

  it("A: records product_id from the resolved target on a valid click", async () => {
    await GET(makeRequest(), makeContext());

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ productId: TARGET.productId }));
  });

  it("G: stores src/campaign attribution from the query string", async () => {
    await GET(makeRequest("?src=x&campaign=campaign-123"), makeContext());

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ source: "x", campaign: "campaign-123" }));
  });

  it("G: accepts `social` as an alias for `src` when src is absent", async () => {
    await GET(makeRequest("?social=threads"), makeContext());

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ source: "threads" }));
  });

  it("H: an unrecognized src value is normalized to 'other', never stored raw or dropped silently", async () => {
    await GET(makeRequest("?src=some-random-newsletter"), makeContext());

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ source: "other" }));
  });

  it("I: stores only the referer's hostname, never the full URL with path/query", async () => {
    await GET(makeRequest("", { headers: { referer: "https://x.com/some/path?tracking=abc" } }), makeContext());

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ referrer: "x.com" }));
  });

  it("J: classifies device type from the User-Agent header", async () => {
    await GET(
      makeRequest("", {
        headers: {
          "user-agent":
            "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        },
      }),
      makeContext()
    );

    expect(recordAffiliateClick).toHaveBeenCalledWith(expect.objectContaining({ deviceType: "mobile" }));
  });

  it("K: a request carrying the Sec-Purpose: prefetch header still redirects but does NOT record a click", async () => {
    const response = await GET(makeRequest("", { headers: { "sec-purpose": "prefetch" } }), makeContext());

    expect(response.status).toBe(307);
    expect(recordAffiliateClick).not.toHaveBeenCalled();
  });

  it("K: a known bot/link-preview User-Agent still redirects but does NOT record a click", async () => {
    const response = await GET(makeRequest("", { headers: { "user-agent": "facebookexternalhit/1.1" } }), makeContext());

    expect(response.status).toBe(307);
    expect(recordAffiliateClick).not.toHaveBeenCalled();
  });

  it("C: still redirects even when recordAffiliateClick itself rejects — analytics must never block the redirect", async () => {
    vi.mocked(recordAffiliateClick).mockRejectedValue(new Error("insert failed"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = await GET(makeRequest(), makeContext());

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe(TARGET.destinationUrl.toString());

    consoleErrorSpy.mockRestore();
  });
});
