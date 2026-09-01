import { beforeEach, describe, expect, it, vi } from "vitest";

const { safeFetchTextMock } = vi.hoisted(() => ({ safeFetchTextMock: vi.fn() }));

vi.mock("@/ingestion/adapters/web-crawl/discovery/fetch", async () => {
  const actual = await vi.importActual<typeof import("@/ingestion/adapters/web-crawl/discovery/fetch")>(
    "@/ingestion/adapters/web-crawl/discovery/fetch"
  );

  return { ...actual, safeFetchText: safeFetchTextMock };
});

// Read-only guarantee (task item 4: "diagnostic must never persist"): any
// attempt to touch the database through the shared admin client throws
// immediately, so a future accidental import of a repository/write path
// fails this suite loudly instead of silently passing.
vi.mock("@/lib/supabase-admin", () => ({
  supabaseAdmin: new Proxy(
    {},
    {
      get() {
        throw new Error("inspectWatchPage must never touch the database");
      },
    }
  ),
}));

import { inspectWatchPage } from "./inspect-watch-page";

const STATIC_HUB_HTML = `<!doctype html><html><body>
<a href="/product/widget-1">Widget 1</a>
<a href="/product/widget-2">Widget 2</a>
<a href="/product/widget-3">Widget 3</a>
</body></html>`;

const NOT_WATCHABLE_HTML = `<!doctype html><html><body><h1>Terms and Conditions</h1><p>Cashback campaign terms apply.</p></body></html>`;

beforeEach(() => {
  vi.clearAllMocks();
});

describe("inspectWatchPage — happy path", () => {
  it("fetches once, extracts signals, and reports qualification + rendering classification for a real hub", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.senheng.com.my/hot-deals/",
      contentType: "text/html; charset=utf-8",
      text: STATIC_HUB_HTML,
    });

    const result = await inspectWatchPage("https://www.senheng.com.my/hot-deals/");

    expect(safeFetchTextMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.productLinkCount).toBe(3);
    expect(result.structuredProductCount).toBe(0);
    expect(result.qualification).toEqual({ watchable: true, reason: "3 product-classified links found" });
    expect(result.rendering.classification).toBe("STATIC_PRODUCT_HTML");
    expect(result.responseBytes).toBeGreaterThan(0);
  });

  it("reports not-watchable qualification WITHOUT throwing or persisting — diagnostic only, never flips the real target", async () => {
    safeFetchTextMock.mockResolvedValue({
      ok: true,
      url: "https://www.senheng.com.my/promotions/cashback-terms/",
      contentType: "text/html",
      text: NOT_WATCHABLE_HTML,
    });

    const result = await inspectWatchPage("https://www.senheng.com.my/promotions/cashback-terms/");

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;

    expect(result.qualification.watchable).toBe(false);
  });
});

describe("inspectWatchPage — fetch failure", () => {
  it("returns a typed fetch_failed result, never throws", async () => {
    safeFetchTextMock.mockResolvedValue({ ok: false, reason: "timeout" });

    const result = await inspectWatchPage("https://www.senheng.com.my/hot-deals/");

    expect(result).toEqual({ status: "fetch_failed", requestedUrl: "https://www.senheng.com.my/hot-deals/", reason: "timeout" });
  });
});

describe("inspectWatchPage — invalid input", () => {
  it("returns invalid_url for a non-http(s) scheme without ever calling safeFetchText", async () => {
    const result = await inspectWatchPage("javascript:alert(1)");

    expect(result.status).toBe("invalid_url");
    expect(safeFetchTextMock).not.toHaveBeenCalled();
  });
});
