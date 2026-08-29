import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, fromSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { retrySocialPost } from "./actions";
import { IDLE_SOCIAL_ACTION_STATE } from "./types";

const POST_ID = "11111111-1111-1111-1111-111111111111";

let updateSpy: ReturnType<typeof vi.fn<(payload: Record<string, unknown>) => void>>;

function mockPost(status: string, scheduledAt: string | null) {
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();

  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => ({
        maybeSingle: () =>
          Promise.resolve({
            data: { id: POST_ID, deal_id: "deal-1", platform: "x", status, caption: "c", scheduled_at: scheduledAt },
            error: null,
          }),
      }),
    }),
    update: (payload: Record<string, unknown>) => {
      updateSpy(payload);

      return {
        eq: () => ({
          eq: () => ({
            select: () => Promise.resolve({ data: [{ id: POST_ID }], error: null }),
          }),
        }),
      };
    },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("retrySocialPost — admin retry valid transition", () => {
  it("returns a failed, scheduled post to 'scheduled' when it still has a scheduledAt", async () => {
    mockPost("failed", "2026-08-29T11:00:00.000Z");

    const result = await retrySocialPost(POST_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result).toEqual({ status: "ok" });
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        status: "scheduled",
        publish_error_code: null,
        last_error: null,
        publish_next_attempt_at: null,
        attempt_count: 0,
      })
    );
  });

  it("returns a failed post with no scheduledAt to 'approved'", async () => {
    mockPost("failed", null);

    const result = await retrySocialPost(POST_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result).toEqual({ status: "ok" });
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "approved" }));
  });

  it("calls requireAdmin()", async () => {
    mockPost("failed", null);

    await retrySocialPost(POST_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });
});

describe("retrySocialPost — rejects non-failed statuses", () => {
  it.each(["published", "cancelled", "rejected", "draft", "pending_review", "approved", "scheduled", "publishing"] as const)(
    "rejects retry from status=%s without writing anything",
    async (status) => {
      mockPost(status, null);

      const result = await retrySocialPost(POST_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

      expect(result.status).toBe("error");
      expect(updateSpy).not.toHaveBeenCalled();
    }
  );
});

describe("retrySocialPost — not found", () => {
  it("returns an error for an invalid id shape, without ever reading the DB", async () => {
    requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });

    const result = await retrySocialPost("not-a-uuid", IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("error");
    expect(fromSpy).not.toHaveBeenCalled();
  });
});
