import { beforeEach, describe, expect, it, vi } from "vitest";

const { fromSpy, isSocialPublishingEnabledMock, getSocialPublisherMock } = vi.hoisted(() => ({
  fromSpy: vi.fn(),
  isSocialPublishingEnabledMock: vi.fn(),
  getSocialPublisherMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("./feature-flag", () => ({ isSocialPublishingEnabled: isSocialPublishingEnabledMock }));
vi.mock("./registry", () => ({ getSocialPublisher: getSocialPublisherMock }));

import { previewDueSocialPosts } from "./dry-run";

const NOW = new Date("2026-08-29T12:00:00.000Z");

function mockRows(scheduledRows: unknown[], retryRows: unknown[]) {
  fromSpy.mockImplementation(() => ({
    select: () => ({
      eq: (_column: string, value: string) => {
        if (value === "scheduled") {
          return { lte: () => ({ limit: () => Promise.resolve({ data: scheduledRows, error: null }) }) };
        }

        return {
          not: () => ({ lte: () => ({ limit: () => Promise.resolve({ data: retryRows, error: null }) }) }),
        };
      },
    }),
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  isSocialPublishingEnabledMock.mockReturnValue(true);
  getSocialPublisherMock.mockReturnValue({ platform: "x", publish: vi.fn() });
});

describe("previewDueSocialPosts — no writes", () => {
  it("never calls insert/update/delete on the mocked client (would throw — not stubbed)", async () => {
    mockRows([], []);

    const result = await previewDueSocialPosts(NOW);

    expect(result.status).toBe("ok");
  });
});

describe("previewDueSocialPosts — wouldProcess reasoning", () => {
  it("reports wouldProcess: true when enabled and a publisher is available", async () => {
    mockRows(
      [{ id: "p1", platform: "x", status: "scheduled", scheduled_at: "2026-08-29T11:00:00.000Z", publish_next_attempt_at: null, attempt_count: 0 }],
      []
    );

    const result = await previewDueSocialPosts(NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.rows[0].wouldProcess).toBe(true);
      expect(result.rows[0].publisherConfigured).toBe(true);
    }
  });

  it("reports wouldProcess: false with a clear reason when publishing is disabled", async () => {
    isSocialPublishingEnabledMock.mockReturnValue(false);
    mockRows(
      [{ id: "p1", platform: "x", status: "scheduled", scheduled_at: "2026-08-29T11:00:00.000Z", publish_next_attempt_at: null, attempt_count: 0 }],
      []
    );

    const result = await previewDueSocialPosts(NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.rows[0].wouldProcess).toBe(false);
      expect(result.rows[0].reason).toMatch(/disabled/i);
    }
  });

  it("reports wouldProcess: false with a clear reason when no publisher is available", async () => {
    getSocialPublisherMock.mockReturnValue(undefined);
    mockRows(
      [{ id: "p1", platform: "facebook", status: "scheduled", scheduled_at: "2026-08-29T11:00:00.000Z", publish_next_attempt_at: null, attempt_count: 0 }],
      []
    );

    const result = await previewDueSocialPosts(NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.rows[0].wouldProcess).toBe(false);
      expect(result.rows[0].publisherConfigured).toBe(false);
      expect(result.rows[0].reason).toMatch(/no.*publisher/i);
    }
  });

  it("includes attemptCount and scheduledAt from the row", async () => {
    mockRows(
      [{ id: "p1", platform: "x", status: "scheduled", scheduled_at: "2026-08-29T11:00:00.000Z", publish_next_attempt_at: null, attempt_count: 3 }],
      []
    );

    const result = await previewDueSocialPosts(NOW);

    expect(result.status).toBe("ok");
    if (result.status === "ok") {
      expect(result.rows[0].attemptCount).toBe(3);
      expect(result.rows[0].scheduledAt).toBe("2026-08-29T11:00:00.000Z");
    }
  });
});

describe("previewDueSocialPosts — error handling", () => {
  it("returns status:error when a query fails, without throwing", async () => {
    fromSpy.mockImplementation(() => ({
      select: () => ({
        eq: (_column: string, value: string) => {
          if (value === "scheduled") {
            return { lte: () => ({ limit: () => Promise.resolve({ data: null, error: { message: "db down" } }) }) };
          }

          return { not: () => ({ lte: () => ({ limit: () => Promise.resolve({ data: [], error: null }) }) }) };
        },
      }),
    }));

    const result = await previewDueSocialPosts(NOW);

    expect(result).toEqual({ status: "error" });
  });
});
