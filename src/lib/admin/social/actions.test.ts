import { beforeEach, describe, expect, it, vi } from "vitest";

const { requireAdminMock, fromSpy } = vi.hoisted(() => ({
  requireAdminMock: vi.fn(),
  fromSpy: vi.fn(),
}));

vi.mock("@/lib/auth/admin", () => ({ requireAdmin: requireAdminMock }));
vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { approveSocialCampaign, createManualSocialPostAction, rejectSocialCampaign, retrySocialPost } from "./actions";
import { IDLE_SOCIAL_ACTION_STATE } from "./types";

const POST_ID = "11111111-1111-1111-1111-111111111111";
const CAMPAIGN_ID = "99999999-9999-9999-9999-999999999999";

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

function manualPostFormData(fields: Record<string, string>): FormData {
  const formData = new FormData();

  for (const [key, value] of Object.entries(fields)) {
    formData.set(key, value);
  }

  return formData;
}

let insertSpy: ReturnType<typeof vi.fn<(payload: Record<string, unknown>) => void>>;

function mockInsert(error: { message: string } | null = null) {
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  insertSpy = vi.fn<(payload: Record<string, unknown>) => void>();

  fromSpy.mockImplementation(() => ({
    insert: (payload: Record<string, unknown>) => {
      insertSpy(payload);

      return Promise.resolve({ error });
    },
  }));
}

describe("createManualSocialPostAction — admin required", () => {
  it("calls requireAdmin() before doing anything else", async () => {
    mockInsert();

    await createManualSocialPostAction(IDLE_SOCIAL_ACTION_STATE, manualPostFormData({ platform: "x", text: "Hello" }));

    expect(requireAdminMock).toHaveBeenCalledTimes(1);
  });
});

describe("createManualSocialPostAction — X post creation", () => {
  it("inserts a row with deal_id: null, platform: x, status: pending_review, generation_source: manual", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "A brand new deal just dropped!" })
    );

    expect(result).toEqual({ status: "ok" });
    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        deal_id: null,
        platform: "x",
        status: "pending_review",
        caption: "A brand new deal just dropped!",
        generation_source: "manual",
        content_version: 1,
        image_url: null,
        destination_url: null,
      })
    );
  });
});

describe("createManualSocialPostAction — Threads post creation", () => {
  it("inserts a row with platform: threads", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "threads", text: "Check out this deal" })
    );

    expect(result).toEqual({ status: "ok" });
    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ platform: "threads", status: "pending_review", generation_source: "manual" })
    );
  });
});

describe("createManualSocialPostAction — empty text rejected", () => {
  it("rejects empty text without inserting anything", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(IDLE_SOCIAL_ACTION_STATE, manualPostFormData({ platform: "x", text: "" }));

    expect(result.status).toBe("error");
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects whitespace-only text without inserting anything", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "   " })
    );

    expect(result.status).toBe("error");
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe("createManualSocialPostAction — X over 280 chars rejected", () => {
  it("rejects text over 280 characters for X without inserting anything", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "a".repeat(281) })
    );

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toMatch(/280/);
    }
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("accepts text at exactly 280 characters for X", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "a".repeat(280) })
    );

    expect(result).toEqual({ status: "ok" });
  });
});

describe("createManualSocialPostAction — Threads over 500 chars rejected", () => {
  it("rejects text over 500 characters for Threads without inserting anything", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "threads", text: "a".repeat(501) })
    );

    expect(result.status).toBe("error");
    if (result.status === "error") {
      expect(result.message).toMatch(/500/);
    }
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("accepts text at exactly 500 characters for Threads", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "threads", text: "a".repeat(500) })
    );

    expect(result).toEqual({ status: "ok" });
  });
});

describe("createManualSocialPostAction — invalid platform rejected", () => {
  it("rejects a platform outside x/threads without inserting anything", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "facebook", text: "Hello" })
    );

    expect(result.status).toBe("error");
    expect(insertSpy).not.toHaveBeenCalled();
  });

  it("rejects a missing platform", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(IDLE_SOCIAL_ACTION_STATE, manualPostFormData({ text: "Hello" }));

    expect(result.status).toBe("error");
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe("createManualSocialPostAction — optional scheduled time", () => {
  it("stores a valid future scheduledAt on scheduled_at, still as pending_review", async () => {
    mockInsert();

    const future = new Date(Date.now() + 60 * 60 * 1000);
    const pad = (value: number) => String(value).padStart(2, "0");
    const localValue = `${future.getFullYear()}-${pad(future.getMonth() + 1)}-${pad(future.getDate())}T${pad(future.getHours())}:${pad(future.getMinutes())}`;

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "Hello", scheduledAt: localValue })
    );

    expect(result).toEqual({ status: "ok" });
    expect(insertSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "pending_review", scheduled_at: expect.any(String) })
    );
  });

  it("leaves scheduled_at null when the field is omitted", async () => {
    mockInsert();

    await createManualSocialPostAction(IDLE_SOCIAL_ACTION_STATE, manualPostFormData({ platform: "x", text: "Hello" }));

    expect(insertSpy).toHaveBeenCalledWith(expect.objectContaining({ scheduled_at: null }));
  });

  it("rejects a scheduled time in the past", async () => {
    mockInsert();

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "Hello", scheduledAt: "2020-01-01T00:00" })
    );

    expect(result.status).toBe("error");
    expect(insertSpy).not.toHaveBeenCalled();
  });
});

describe("createManualSocialPostAction — DB failure", () => {
  it("returns an error (never throws) when the insert fails", async () => {
    mockInsert({ message: "db down" });
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await createManualSocialPostAction(
      IDLE_SOCIAL_ACTION_STATE,
      manualPostFormData({ platform: "x", text: "Hello" })
    );

    expect(result.status).toBe("error");

    consoleErrorSpy.mockRestore();
  });
});

/** Every row sharing `campaignId`, and a spy recording every update() payload+target-id, for the campaign-level approve/reject actions (task 13, section 3). */
function mockCampaignRows(rows: Array<{ id: string; status: string }>) {
  requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });
  updateSpy = vi.fn<(payload: Record<string, unknown>) => void>();
  const byId = new Map(rows.map((row) => [row.id, row]));

  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: () => Promise.resolve({ data: rows, error: null }),
    }),
    update: (payload: Record<string, unknown>) => {
      updateSpy(payload);

      return {
        eq: (_col: string, id: string) => ({
          eq: (_statusCol: string, expectedStatus: string) => ({
            select: () => {
              const row = byId.get(id);
              const matches = row && row.status === expectedStatus;

              return Promise.resolve({ data: matches ? [{ id }] : [], error: null });
            },
          }),
        }),
      };
    },
  }));
}

describe("approveSocialCampaign — approves every eligible platform delivery in the campaign, never a separate per-platform approval (task 13, section 3)", () => {
  it("approves every pending_review row sharing the campaignId", async () => {
    mockCampaignRows([
      { id: "post-x", status: "pending_review" },
      { id: "post-threads", status: "pending_review" },
    ]);

    const result = await approveSocialCampaign(CAMPAIGN_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("ok");
    expect(updateSpy).toHaveBeenCalledTimes(2);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "approved" }));
  });

  it("a row already published/rejected is simply skipped, never re-approved or erroring the whole campaign", async () => {
    mockCampaignRows([
      { id: "post-x", status: "pending_review" },
      { id: "post-threads", status: "published" },
    ]);

    const result = await approveSocialCampaign(CAMPAIGN_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("ok");
    expect(updateSpy).toHaveBeenCalledTimes(1);
  });

  it("returns not-found for an unknown/invalid campaign id", async () => {
    requireAdminMock.mockResolvedValue({ userId: "admin-1", email: "a@b.com", role: "admin" });

    const result = await approveSocialCampaign("not-a-uuid", IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("error");
  });
});

describe("rejectSocialCampaign — rejects/cancels every unpublished platform delivery, never a published one (task 13, section 3)", () => {
  it("rejects a pending_review row and cancels an already-approved row in the SAME campaign", async () => {
    mockCampaignRows([
      { id: "post-x", status: "pending_review" },
      { id: "post-threads", status: "approved" },
    ]);

    const result = await rejectSocialCampaign(CAMPAIGN_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("ok");
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected" }));
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "cancelled" }));
  });

  it("never touches an already-PUBLISHED row — a successful delivery is never resent or undone", async () => {
    mockCampaignRows([
      { id: "post-x", status: "published" },
      { id: "post-threads", status: "pending_review" },
    ]);

    const result = await rejectSocialCampaign(CAMPAIGN_ID, IDLE_SOCIAL_ACTION_STATE, new FormData());

    expect(result.status).toBe("ok");
    expect(updateSpy).toHaveBeenCalledTimes(1);
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "rejected" }));
  });
});
