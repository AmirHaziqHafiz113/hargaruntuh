import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  updateSpy,
  fromSpy,
  claimSocialPostForPublishingMock,
  loadDueSocialPostCandidatesMock,
  isSocialPublishingEnabledMock,
  getSocialPublisherMock,
  recoverStalePublishingPostsMock,
  recordOperationalEventMock,
} = vi.hoisted(() => ({
  updateSpy: vi.fn(),
  fromSpy: vi.fn(),
  claimSocialPostForPublishingMock: vi.fn(),
  loadDueSocialPostCandidatesMock: vi.fn(),
  isSocialPublishingEnabledMock: vi.fn(),
  getSocialPublisherMock: vi.fn(),
  recoverStalePublishingPostsMock: vi.fn(),
  recordOperationalEventMock: vi.fn(),
}));

vi.mock("@/lib/supabase-admin", () => ({ supabaseAdmin: { from: fromSpy } }));
vi.mock("@/operations/monitoring/record-event", () => ({ recordOperationalEvent: recordOperationalEventMock }));
vi.mock("./claim", () => ({ claimSocialPostForPublishing: claimSocialPostForPublishingMock }));
vi.mock("./due-posts", () => ({ loadDueSocialPostCandidates: loadDueSocialPostCandidatesMock }));
vi.mock("./feature-flag", () => ({ isSocialPublishingEnabled: isSocialPublishingEnabledMock }));
vi.mock("./registry", () => ({ getSocialPublisher: getSocialPublisherMock }));
vi.mock("./stale-recovery", () => ({ recoverStalePublishingPosts: recoverStalePublishingPostsMock }));

import { processDueSocialPosts } from "./outbox-service";

const NOW = new Date("2026-08-29T12:00:00.000Z");

const CANDIDATE = {
  id: "post-1",
  platform: "x" as const,
  status: "scheduled" as const,
  caption: "caption",
  destinationUrl: "https://cheapskit.com/products/p",
  imageUrl: null,
  contentVersion: 1,
  attemptCount: 0,
  scheduledAt: "2026-08-29T11:00:00.000Z",
  publishNextAttemptAt: null,
};

function mockUpdateChain() {
  fromSpy.mockImplementation(() => ({
    update: (payload: Record<string, unknown>) => {
      updateSpy(payload);

      return { eq: () => ({ eq: () => Promise.resolve({ error: null }) }) };
    },
  }));
}

beforeEach(() => {
  vi.clearAllMocks();
  isSocialPublishingEnabledMock.mockReturnValue(true);
  loadDueSocialPostCandidatesMock.mockResolvedValue([]);
  claimSocialPostForPublishingMock.mockResolvedValue("claimed");
  recoverStalePublishingPostsMock.mockResolvedValue(undefined);
  mockUpdateChain();
});

describe("processDueSocialPosts — feature gate OFF", () => {
  it("does nothing at all when disabled — no stale recovery, no candidate load, no claim", async () => {
    isSocialPublishingEnabledMock.mockReturnValue(false);

    await processDueSocialPosts(NOW);

    expect(recoverStalePublishingPostsMock).not.toHaveBeenCalled();
    expect(loadDueSocialPostCandidatesMock).not.toHaveBeenCalled();
    expect(claimSocialPostForPublishingMock).not.toHaveBeenCalled();
  });

  it("never calls publish(), even when the registry would resolve a configured, working provider", async () => {
    isSocialPublishingEnabledMock.mockReturnValue(false);
    const configuredPublisher = { platform: "x", publish: vi.fn().mockResolvedValue({ success: true }) };
    getSocialPublisherMock.mockReturnValue(configuredPublisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(configuredPublisher.publish).not.toHaveBeenCalled();
  });
});

describe("processDueSocialPosts — successful publish transition", () => {
  it("claims, publishes, and marks the post published with the provider's external id/url", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: true,
      externalPostId: "ext-1",
      externalPostUrl: "https://x.com/foo/status/1",
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(claimSocialPostForPublishingMock).toHaveBeenCalledWith({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });
    expect(publisher.publish).toHaveBeenCalledWith(
      expect.objectContaining({ id: "post-1", idempotencyKey: "x:post-1:v1" })
    );
    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "published", external_post_id: "ext-1", external_post_url: "https://x.com/foo/status/1" })
    );
    expect(recordOperationalEventMock).not.toHaveBeenCalled();
  });

  it("H: the assembled publish payload contains BOTH the caption and the candidate's image URL — media-ready", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: true,
      externalPostId: "ext-1",
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([{ ...CANDIDATE, imageUrl: "https://cdn.example.com/product.jpg" }]);

    await processDueSocialPosts(NOW);

    expect(publisher.publish).toHaveBeenCalledWith(
      expect.objectContaining({ caption: "caption", imageUrl: "https://cdn.example.com/product.jpg" })
    );
  });
});

describe("processDueSocialPosts — failed retryable publish", () => {
  it("marks the post failed with a future publish_next_attempt_at and records an operational event", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: true,
      providerErrorCode: "timeout",
      safeErrorSummary: "timed out",
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", publish_error_code: "timeout", last_error: "timed out" })
    );
    const call = updateSpy.mock.calls[0][0];
    expect(call.publish_next_attempt_at).not.toBeNull();
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "social_publish_failed" })
    );
  });
});

describe("processDueSocialPosts — failed non-retryable publish", () => {
  it("marks the post failed with publish_next_attempt_at: null", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: "unauthorized",
      safeErrorSummary: "not authorized",
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ status: "failed", publish_next_attempt_at: null, publish_error_code: "unauthorized" })
    );
    expect(recordOperationalEventMock).toHaveBeenCalledWith(
      expect.objectContaining({ eventType: "social_publish_failed" })
    );
  });
});

describe("processDueSocialPosts — attempt cap reached", () => {
  it("stops scheduling a retry once the attempt cap is reached, even for a retryable error", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: false,
      externalPostId: null,
      externalPostUrl: null,
      retryable: true,
      providerErrorCode: "timeout",
      safeErrorSummary: "timed out",
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([{ ...CANDIDATE, attemptCount: 4, status: "failed" }]);

    await processDueSocialPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ publish_next_attempt_at: null }));
  });
});

describe("processDueSocialPosts — claim race", () => {
  it("never calls the publisher when the claim is lost", async () => {
    claimSocialPostForPublishingMock.mockResolvedValue("lost");
    const publisher = { platform: "x", publish: vi.fn() };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(publisher.publish).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe("processDueSocialPosts — no publisher available", () => {
  it("marks the post failed as unsupported_platform, never calling any publisher", async () => {
    getSocialPublisherMock.mockReturnValue(undefined);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ publish_error_code: "unsupported_platform" }));
  });
});

describe("processDueSocialPosts — no candidates", () => {
  it("does nothing when there is nothing due", async () => {
    loadDueSocialPostCandidatesMock.mockResolvedValue([]);

    await processDueSocialPosts(NOW);

    expect(claimSocialPostForPublishingMock).not.toHaveBeenCalled();
    expect(updateSpy).not.toHaveBeenCalled();
  });
});

describe("processDueSocialPosts — resilience", () => {
  it("never throws even when the publisher itself throws", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockRejectedValue(new Error("boom")) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(processDueSocialPosts(NOW)).resolves.toBeUndefined();
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "failed" }));

    consoleErrorSpy.mockRestore();
  });

  it("never throws when loadDueSocialPostCandidates itself rejects", async () => {
    loadDueSocialPostCandidatesMock.mockRejectedValue(new Error("db down"));
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(processDueSocialPosts(NOW)).resolves.toBeUndefined();

    consoleErrorSpy.mockRestore();
  });

  it("processes every candidate even when one throws", async () => {
    const failing = { ...CANDIDATE, id: "post-fail" };
    const ok = { ...CANDIDATE, id: "post-ok" };
    claimSocialPostForPublishingMock.mockImplementation(({ id }: { id: string }) =>
      id === "post-fail" ? Promise.reject(new Error("claim exploded")) : Promise.resolve("claimed")
    );
    const publisher = {
      platform: "x",
      publish: vi.fn().mockResolvedValue({
        success: true,
        externalPostId: "ext-ok",
        externalPostUrl: null,
        retryable: false,
        providerErrorCode: null,
        safeErrorSummary: null,
      }),
    };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([failing, ok]);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(processDueSocialPosts(NOW)).resolves.toBeUndefined();
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "published" }));

    consoleErrorSpy.mockRestore();
  });
});

describe("processDueSocialPosts — manual post with no destination_url", () => {
  it("publishes a manual text-only post (destinationUrl: null) — regression test for the production skip", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: true,
      externalPostId: "ext-manual",
      externalPostUrl: "https://x.com/foo/status/2",
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    const manualCandidate = { ...CANDIDATE, id: "manual-post-1", destinationUrl: null, caption: "Cheapskit is getting ready." };
    loadDueSocialPostCandidatesMock.mockResolvedValue([manualCandidate]);

    await processDueSocialPosts(NOW);

    expect(publisher.publish).toHaveBeenCalledWith(
      expect.objectContaining({ id: "manual-post-1", caption: "Cheapskit is getting ready.", destinationUrl: null })
    );
    expect(updateSpy).toHaveBeenCalledWith(expect.objectContaining({ status: "published", external_post_id: "ext-manual" }));
  });

  it("claims the row exactly once, with the expected attempt count unchanged by the prior (now-removed) skip", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: true,
      externalPostId: "ext-1",
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    const manualCandidate = { ...CANDIDATE, destinationUrl: null };
    loadDueSocialPostCandidatesMock.mockResolvedValue([manualCandidate]);

    await processDueSocialPosts(NOW);

    expect(claimSocialPostForPublishingMock).toHaveBeenCalledTimes(1);
    expect(claimSocialPostForPublishingMock).toHaveBeenCalledWith({
      id: "post-1",
      expectedStatus: "scheduled",
      expectedAttemptCount: 0,
      now: NOW,
    });
  });
});

describe("processDueSocialPosts — deal-generated post behavior preserved", () => {
  it("still passes the deal-generated destination_url through to the publisher unchanged", async () => {
    const publisher = { platform: "x", publish: vi.fn().mockResolvedValue({
      success: true,
      externalPostId: "ext-deal",
      externalPostUrl: null,
      retryable: false,
      providerErrorCode: null,
      safeErrorSummary: null,
    }) };
    getSocialPublisherMock.mockReturnValue(publisher);
    loadDueSocialPostCandidatesMock.mockResolvedValue([CANDIDATE]);

    await processDueSocialPosts(NOW);

    expect(publisher.publish).toHaveBeenCalledWith(
      expect.objectContaining({ destinationUrl: "https://cheapskit.com/products/p" })
    );
  });
});

describe("processDueSocialPosts — batch bound", () => {
  it("passes the configured batch size to loadDueSocialPostCandidates", async () => {
    await processDueSocialPosts(NOW);

    expect(loadDueSocialPostCandidatesMock).toHaveBeenCalledWith(NOW, expect.any(Number));
  });
});
