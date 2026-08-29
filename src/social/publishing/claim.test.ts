import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy } = vi.hoisted(() => ({ fromSpy: vi.fn() }));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));

import { claimSocialPostForPublishing } from "./claim";

const NOW = new Date("2026-08-29T12:00:00.000Z");

let updateSpy: ReturnType<typeof vi.fn<(payload: Record<string, unknown>) => void>>;
let eqCalls: Array<[string, unknown]>;

function mockChain(matchedRows: unknown[] | null, error: { message: string } | null = null) {
  updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();
  eqCalls = [];

  fromSpy.mockImplementation(() => ({
    update: (payload: Record<string, unknown>) => {
      updateSpy(payload);

      const builder = {
        eq: (column: string, value: unknown) => {
          eqCalls.push([column, value]);

          return builder;
        },
        select: () => Promise.resolve({ data: matchedRows, error }),
      };

      return builder;
    },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("claimSocialPostForPublishing — successful claim", () => {
  it("returns 'claimed' and writes the expected transition fields when the guard matches", async () => {
    mockChain([{ id: "post-1" }]);

    const outcome = await claimSocialPostForPublishing({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });

    expect(outcome).toBe("claimed");
    expect(updateSpy).toHaveBeenCalledWith({
      status: "publishing",
      publishing_started_at: NOW.toISOString(),
      publish_last_attempt_at: NOW.toISOString(),
      attempt_count: 1,
    });
  });

  it("guards the update on id, the exact expected status, and the exact expected attempt count", async () => {
    mockChain([{ id: "post-1" }]);

    await claimSocialPostForPublishing({ id: "post-1", expectedStatus: "failed", expectedAttemptCount: 3, now: NOW });

    expect(eqCalls).toContainEqual(["id", "post-1"]);
    expect(eqCalls).toContainEqual(["status", "failed"]);
    expect(eqCalls).toContainEqual(["attempt_count", 3]);
  });
});

describe("claimSocialPostForPublishing — duplicate concurrent claim prevented", () => {
  it("returns 'lost' when the guard matches zero rows (already claimed by another invocation)", async () => {
    mockChain([]);

    const outcome = await claimSocialPostForPublishing({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });

    expect(outcome).toBe("lost");
  });

  it("returns 'lost' when the update matches null data", async () => {
    mockChain(null);

    const outcome = await claimSocialPostForPublishing({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });

    expect(outcome).toBe("lost");
  });
});

describe("claimSocialPostForPublishing — error handling", () => {
  it("returns 'error' (never throws) when the update itself fails", async () => {
    mockChain(null, { message: "db down" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await claimSocialPostForPublishing({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });

    expect(outcome).toBe("error");

    consoleErrorSpy.mockRestore();
  });

  it("returns 'error' (never throws) when the client itself throws", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const outcome = await claimSocialPostForPublishing({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });

    expect(outcome).toBe("error");

    consoleErrorSpy.mockRestore();
  });
});
