import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, recordOperationalEventMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));

import { recoverStalePublishingPosts } from "./stale-recovery";

const NOW = new Date("2026-08-29T12:00:00.000Z");
const STALE_STARTED_AT = "2026-08-29T11:00:00.000Z"; // 60 min ago — past the 10-minute threshold
const FRESH_STARTED_AT = "2026-08-29T11:58:00.000Z"; // 2 min ago — within the threshold

let updateSpy: ReturnType<typeof vi.fn<(payload: Record<string, unknown>) => void>>;

function mockChain(candidateRows: unknown[], updateMatches = true) {
  updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();

  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: candidateRows, error: null }) }) }),
    }),
    update: (payload: Record<string, unknown>) => {
      updateSpy(payload);

      return {
        eq: () => ({
          eq: () => ({
            eq: () => ({
              select: () => Promise.resolve({ data: updateMatches ? [{ id: "row" }] : [], error: null }),
            }),
          }),
        }),
      };
    },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("recoverStalePublishingPosts — stale row recovered", () => {
  it("moves a stale publishing row to failed with a scheduled retry, and records one operational event", async () => {
    mockChain([{ id: "post-1", attempt_count: 1, publishing_started_at: STALE_STARTED_AT }]);

    await recoverStalePublishingPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", publishing_started_at: null, publish_error_code: "timeout" })
    );
    const payload = updateSpy.mock.calls[0][0];
    expect(payload.publish_next_attempt_at).not.toBeNull();
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "social_publishing_recovered", metadata: { postId: "post-1" } })
    );
  });

  it("gives up (publish_next_attempt_at: null) once the recovered attempt reaches the cap", async () => {
    mockChain([{ id: "post-1", attempt_count: 5, publishing_started_at: STALE_STARTED_AT }]);

    await recoverStalePublishingPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ publish_next_attempt_at: null }));
  });
});

describe("recoverStalePublishingPosts — not actually stale", () => {
  it("does nothing for a publishing row still within the stale threshold", async () => {
    mockChain([{ id: "post-1", attempt_count: 0, publishing_started_at: FRESH_STARTED_AT }]);

    await recoverStalePublishingPosts(NOW);

    expect(updateSpy).not.toHaveBeenCalled();
    expect(recordOperationalEventMock).not.toHaveBeenCalled();
  });
});

describe("recoverStalePublishingPosts — no candidates", () => {
  it("does nothing when nothing is currently publishing", async () => {
    mockChain([]);

    await recoverStalePublishingPosts(NOW);

    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe("recoverStalePublishingPosts — concurrent guard lost", () => {
  it("does not record an event when the conditional update matches zero rows (original worker won the race)", async () => {
    mockChain([{ id: "post-1", attempt_count: 1, publishing_started_at: STALE_STARTED_AT }], false);

    await recoverStalePublishingPosts(NOW);

    expect(updateSpy).toHaveBeenCalled();
    expect(recordOperationalEventMock).not.toHaveBeenCalled();
  });
});

describe("recoverStalePublishingPosts — resilience", () => {
  it("never throws when the candidate query fails", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({ eq: () => ({ order: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) }) }),
    }));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(recoverStalePublishingPosts(NOW)).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("never throws when the candidate query itself rejects", async () => {
    fromSpy.mockImplementation(() => {
      throw new Error("boom");
    });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(recoverStalePublishingPosts(NOW)).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });
});
