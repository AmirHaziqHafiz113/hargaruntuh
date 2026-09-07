import { describe, expect, it, vi } from "vitest";

// useShopeeQueue.ts imports these Server Actions, which transitively pull
// in @/lib/supabase-admin (throws at module-eval time without real env
// vars — see analyze.test.ts's own precedent for this exact issue). This
// test file only exercises the PURE functions below, never the hook
// itself (this repo's tests are deliberately Node-only, no React
// rendering — see vitest.config.mts), so a bare mock is enough.
vi.mock("@/lib/admin/shopee/actions", () => ({
  analyzeCapturedShopeeLinkAction: vi.fn(),
  analyzeShopeeLinkForQueueAction: vi.fn(),
}));

import {
  buildQueueItems,
  classifyAnalysisResult,
  classifyCaptureFailure,
  findEarlierDuplicate,
  MAX_ITEM_RETRIES,
  MAX_QUEUE_ITEMS,
  needsBrowserCapture,
  parseQueueInput,
  selectNextQueueItem,
  shouldRetryTransientFailure,
  type ShopeeQueueItem,
} from "./useShopeeQueue";
import type { AnalyzeShopeeLinkResult } from "@/shopee/types";

function item(overrides: Partial<ShopeeQueueItem> = {}): ShopeeQueueItem {
  return {
    id: "item-1",
    affiliateUrl: "https://s.shopee.com.my/abc",
    status: "PENDING",
    retryCount: 0,
    ...overrides,
  };
}

describe("parseQueueInput", () => {
  it("A: 20 pasted URLs become 20 queue-ready entries", () => {
    const urls = Array.from({ length: 20 }, (_, i) => `https://s.shopee.com.my/link${i}`);
    const result = parseQueueInput(urls.join("\n"));

    expect(result.urls).toHaveLength(20);
    expect(result.truncated).toBe(false);
  });

  it("B: blank lines are ignored", () => {
    const result = parseQueueInput("https://s.shopee.com.my/a\n\n\n   \nhttps://s.shopee.com.my/b\n");

    expect(result.urls).toEqual(["https://s.shopee.com.my/a", "https://s.shopee.com.my/b"]);
    // 6 raw lines split on \n (including the trailing empty line after the
    // final \n) minus the 2 real URLs = 4 blank lines ignored.
    expect(result.blankLinesIgnored).toBe(4);
  });

  it("C: exact duplicate input links are deduplicated", () => {
    const result = parseQueueInput(
      "https://s.shopee.com.my/a\nhttps://s.shopee.com.my/b\nhttps://s.shopee.com.my/a"
    );

    expect(result.urls).toEqual(["https://s.shopee.com.my/a", "https://s.shopee.com.my/b"]);
    expect(result.duplicatesRemoved).toBe(1);
  });

  it("D: more than MAX_QUEUE_ITEMS distinct links are bounded, not silently unbounded", () => {
    const urls = Array.from({ length: MAX_QUEUE_ITEMS + 10 }, (_, i) => `https://s.shopee.com.my/link${i}`);
    const result = parseQueueInput(urls.join("\n"));

    expect(result.urls).toHaveLength(MAX_QUEUE_ITEMS);
    expect(result.truncated).toBe(true);
  });

  it("M: only whitespace SURROUNDING each line is trimmed — tracking query params are preserved byte-for-byte", () => {
    const messyUrl = "  https://s.shopee.com.my/abc?aff_sub=Campaign1&utm_source=affiliate&sig=AbC123==  ";
    const result = parseQueueInput(messyUrl);

    expect(result.urls).toEqual(["https://s.shopee.com.my/abc?aff_sub=Campaign1&utm_source=affiliate&sig=AbC123=="]);
  });

  it("handles CRLF line endings the same as LF", () => {
    const result = parseQueueInput("https://s.shopee.com.my/a\r\nhttps://s.shopee.com.my/b\r\n");

    expect(result.urls).toEqual(["https://s.shopee.com.my/a", "https://s.shopee.com.my/b"]);
  });
});

describe("buildQueueItems", () => {
  it("produces one PENDING item per URL with a fresh id and zero retries", () => {
    const items = buildQueueItems(["https://s.shopee.com.my/a", "https://s.shopee.com.my/b"], (url) => url);

    expect(items).toEqual([
      { id: "https://s.shopee.com.my/a", affiliateUrl: "https://s.shopee.com.my/a", status: "PENDING", retryCount: 0 },
      { id: "https://s.shopee.com.my/b", affiliateUrl: "https://s.shopee.com.my/b", status: "PENDING", retryCount: 0 },
    ]);
  });
});

describe("selectNextQueueItem", () => {
  it("E: never returns more than the single next PENDING item (concurrency never exceeds 1)", () => {
    const items = [item({ id: "1", status: "PENDING" }), item({ id: "2", status: "PENDING" })];

    const next = selectNextQueueItem(items, false);

    expect(next?.id).toBe("1");
  });

  it("I: a FAILED item does not block the next PENDING item from being found", () => {
    const items = [item({ id: "1", status: "FAILED" }), item({ id: "2", status: "PENDING" })];

    const next = selectNextQueueItem(items, false);

    expect(next?.id).toBe("2");
  });

  it("J: a successfully PUBLISHED first item does not block the second item's turn", () => {
    const items = [item({ id: "1", status: "PUBLISHED" }), item({ id: "2", status: "PENDING" })];

    const next = selectNextQueueItem(items, false);

    expect(next?.id).toBe("2");
  });

  it("K: paused -> no next item is ever selected, even if PENDING items exist", () => {
    const items = [item({ id: "1", status: "PENDING" })];

    expect(selectNextQueueItem(items, true)).toBeNull();
  });

  it("L: resumed (paused=false) -> the next PENDING item is selected again", () => {
    const items = [item({ id: "1", status: "PENDING" })];

    expect(selectNextQueueItem(items, false)?.id).toBe("1");
  });

  it("returns null once nothing is PENDING", () => {
    const items = [item({ id: "1", status: "PUBLISHED" }), item({ id: "2", status: "REJECTED" })];

    expect(selectNextQueueItem(items, false)).toBeNull();
  });
});

describe("shouldRetryTransientFailure", () => {
  it("J: retries transient failures up to MAX_ITEM_RETRIES", () => {
    expect(shouldRetryTransientFailure(0)).toBe(true);
    expect(shouldRetryTransientFailure(MAX_ITEM_RETRIES - 1)).toBe(true);
  });

  it("J: does not retry once MAX_ITEM_RETRIES is reached — no endless retry", () => {
    expect(shouldRetryTransientFailure(MAX_ITEM_RETRIES)).toBe(false);
    expect(shouldRetryTransientFailure(MAX_ITEM_RETRIES + 5)).toBe(false);
  });
});

describe("findEarlierDuplicate", () => {
  it("N: finds an earlier item with the same resolved shopId+itemId", () => {
    const items = [
      item({ id: "1", shopId: "123", itemId: "456", status: "PUBLISHED" }),
      item({ id: "2", shopId: "123", itemId: "456", status: "PENDING" }),
    ];

    const duplicate = findEarlierDuplicate(items, "123", "456", "2");

    expect(duplicate?.id).toBe("1");
  });

  it("does not match itself", () => {
    const items = [item({ id: "1", shopId: "123", itemId: "456" })];

    expect(findEarlierDuplicate(items, "123", "456", "1")).toBeNull();
  });

  it("does not chain through an item that is itself already a DUPLICATE — always points at the original", () => {
    const items = [
      item({ id: "1", shopId: "123", itemId: "456", status: "PUBLISHED" }),
      item({ id: "2", shopId: "123", itemId: "456", status: "DUPLICATE", duplicateOfId: "1" }),
    ];

    const duplicate = findEarlierDuplicate(items, "123", "456", "3");

    expect(duplicate?.id).toBe("1");
  });

  it("returns null when no other item shares this identity", () => {
    const items = [item({ id: "1", shopId: "123", itemId: "456" })];

    expect(findEarlierDuplicate(items, "999", "888", "2")).toBeNull();
  });
});

describe("classifyAnalysisResult", () => {
  it("O: STRONG_DEAL classifies as PUBLISHED — the existing publication pipeline already decided this", () => {
    const result = { status: "STRONG_DEAL", score: 85 } as unknown as AnalyzeShopeeLinkResult;

    expect(classifyAnalysisResult(result)).toMatchObject({ status: "PUBLISHED", verdict: "STRONG_DEAL", score: 85 });
  });

  it("O: ALREADY_EXISTS also classifies as PUBLISHED", () => {
    const result = { status: "ALREADY_EXISTS", score: 0 } as unknown as AnalyzeShopeeLinkResult;

    expect(classifyAnalysisResult(result).status).toBe("PUBLISHED");
  });

  it.each(["NOT_A_DEAL", "MARKET_BENCHMARK_UNAVAILABLE", "WATCH", "IGNORE"])(
    "P: %s classifies as REJECTED — never published",
    (status) => {
      const result = { status } as unknown as AnalyzeShopeeLinkResult;

      expect(classifyAnalysisResult(result).status).toBe("REJECTED");
    }
  );

  it("a transient RESOLUTION_FAILED classifies as TRANSIENT (retryable)", () => {
    const result = { status: "RESOLUTION_FAILED", reason: "timeout" } as unknown as AnalyzeShopeeLinkResult;

    expect(classifyAnalysisResult(result)).toMatchObject({ status: "TRANSIENT" });
  });

  it("a non-transient failure (e.g. INVALID_URL) classifies as FAILED, not TRANSIENT", () => {
    const result = { status: "INVALID_URL", reason: "bad url" } as unknown as AnalyzeShopeeLinkResult;

    expect(classifyAnalysisResult(result).status).toBe("FAILED");
  });
});

describe("classifyCaptureFailure", () => {
  it("CAPTURE_TIMEOUT is TRANSIENT (retryable, per task section 9)", () => {
    expect(classifyCaptureFailure("CAPTURE_TIMEOUT").status).toBe("TRANSIENT");
  });

  it("production bug fix (task Part 6): CAPTURE_INCOMPLETE is now TRANSIENT, not LOGIN_REQUIRED — the extension already retries it for the full capture deadline before ever reporting it", () => {
    expect(classifyCaptureFailure("CAPTURE_INCOMPLETE").status).toBe("TRANSIENT");
  });

  it("G: CAPTURE_LOGIN_REQUIRED (real, deterministic evidence of a login wall) maps to the actionable LOGIN_REQUIRED state", () => {
    expect(classifyCaptureFailure("CAPTURE_LOGIN_REQUIRED").status).toBe("LOGIN_REQUIRED");
  });

  it("CAPTURE_EXTENSION_NOT_FOUND is a distinct, non-retryable FAILED", () => {
    expect(classifyCaptureFailure("CAPTURE_EXTENSION_NOT_FOUND").status).toBe("FAILED");
  });
});

describe("needsBrowserCapture", () => {
  it("is true for NEEDS_PRODUCT_DATA and BROWSER_RESOLUTION_REQUIRED", () => {
    expect(needsBrowserCapture({ status: "NEEDS_PRODUCT_DATA" } as unknown as AnalyzeShopeeLinkResult)).toBe(true);
    expect(needsBrowserCapture({ status: "BROWSER_RESOLUTION_REQUIRED" } as unknown as AnalyzeShopeeLinkResult)).toBe(true);
  });

  it("is false for a terminal result", () => {
    expect(needsBrowserCapture({ status: "STRONG_DEAL" } as unknown as AnalyzeShopeeLinkResult)).toBe(false);
  });
});
