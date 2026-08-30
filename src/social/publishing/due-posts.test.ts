import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { loadDueSocialPostCandidates } from "./due-posts";

const NOW = new Date("2026-08-29T12:00:00.000Z");

const BASE_ROW = {
  id: "post-1",
  platform: "x",
  status: "scheduled",
  caption: "Cheapskit is getting ready.",
  destination_url: null as string | null,
  image_url: null,
  content_version: 1,
  attempt_count: 0,
  scheduled_at: "2026-08-29T11:00:00.000Z",
  publish_next_attempt_at: null,
};

/**
 * A single, reusable chain builder per `.from()` call — mirrors the pattern
 * already used by stale-recovery.test.ts. `loadScheduledDuePosts` and
 * `loadRetryDuePosts` each call `.from("social_posts")` independently (and
 * concurrently, via Promise.all in loadDueSocialPostCandidates), so each
 * gets its own builder instance with its own `statusFilter` closure — no
 * cross-talk between the two queries.
 */
function mockChain(scheduledRows: unknown[], retryRows: unknown[] = []) {
  fromSpy.mockImplementation(() => {
    let statusFilter: string | null = null;

    const builder = {
      select: () => builder,
      eq: (column: string, value: string) => {
        if (column === "status") {
          statusFilter = value;
        }

        return builder;
      },
      lte: () => builder,
      not: () => builder,
      order: () => builder,
      limit: () => {
        const rows = statusFilter === "scheduled" ? scheduledRows : retryRows;

        return Promise.resolve({ data: rows, error: null });
      },
    };

    return builder;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("loadDueSocialPostCandidates — manual post with no destination_url", () => {
  it("is a valid due candidate, not skipped — regression test for the production skip on manual posts", async () => {
    mockChain([{ ...BASE_ROW, destination_url: null }]);

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ id: "post-1", destinationUrl: null, caption: "Cheapskit is getting ready." });
  });

  it("never logs an error for a null destination_url", async () => {
    mockChain([{ ...BASE_ROW, destination_url: null }]);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await loadDueSocialPostCandidates(NOW, 10);

    expect(consoleErrorSpy).not.toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it("a retry-due (failed -> retrying) manual post is also not skipped for its null destination_url", async () => {
    mockChain([], [{ ...BASE_ROW, status: "failed", destination_url: null, publish_next_attempt_at: "2026-08-29T11:30:00.000Z" }]);

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates).toHaveLength(1);
    expect(candidates[0].destinationUrl).toBeNull();
  });
});

describe("loadDueSocialPostCandidates — deal-generated post behavior preserved", () => {
  it("a deal-generated post still carries its destination_url through unchanged", async () => {
    mockChain([{ ...BASE_ROW, destination_url: "https://cheapskit.com/products/some-deal" }]);

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates[0].destinationUrl).toBe("https://cheapskit.com/products/some-deal");
  });
});

describe("loadDueSocialPostCandidates — genuinely invalid rows", () => {
  it("skips a blank caption and logs a safe reason, never the caption content", async () => {
    mockChain([{ ...BASE_ROW, caption: "   " }]);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates).toHaveLength(0);
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      expect.stringContaining("post-1"),
      expect.objectContaining({ reason: "missing_caption" })
    );
    const loggedArgs = consoleErrorSpy.mock.calls.flat();
    expect(loggedArgs.join(" ")).not.toContain("   ");
    consoleErrorSpy.mockRestore();
  });

  it("an empty-string caption is also skipped", async () => {
    mockChain([{ ...BASE_ROW, caption: "" }]);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates).toHaveLength(0);
  });
});

describe("loadDueSocialPostCandidates — mixed batch", () => {
  it("skips only the invalid row, keeping the rest of the batch, and never claims/re-queries for the skip", async () => {
    mockChain([
      { ...BASE_ROW, id: "post-valid", destination_url: null },
      { ...BASE_ROW, id: "post-invalid", caption: "" },
    ]);
    vi.spyOn(console, "error").mockImplementation(() => {});

    const candidates = await loadDueSocialPostCandidates(NOW, 10);

    expect(candidates.map((c) => c.id)).toEqual(["post-valid"]);
    // Loading due candidates never claims/writes anything — from() is only ever asked to select.
    expect(fromSpy).toHaveBeenCalledTimes(2); // one for scheduled-due, one for retry-due
  });
});
