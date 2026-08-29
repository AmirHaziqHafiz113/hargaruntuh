import { beforeEach, describe, expect, it, vi } from "vitest";

const { isXPublisherConfiguredMock, isThreadsPublisherConfiguredMock, isSocialPublishingEnabledMock } = vi.hoisted(() => ({
  isXPublisherConfiguredMock: vi.fn(),
  isThreadsPublisherConfiguredMock: vi.fn(),
  isSocialPublishingEnabledMock: vi.fn(),
}));

vi.mock("../providers/x", () => ({ isXPublisherConfigured: isXPublisherConfiguredMock }));
vi.mock("../providers/threads", () => ({ isThreadsPublisherConfigured: isThreadsPublisherConfiguredMock }));
vi.mock("./feature-flag", () => ({ isSocialPublishingEnabled: isSocialPublishingEnabledMock }));

import { getSocialProviderReadiness } from "./readiness";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("getSocialProviderReadiness — never contacts a remote provider", () => {
  it("only calls the local config-presence checks and the local feature flag — no fetch", async () => {
    isXPublisherConfiguredMock.mockReturnValue(false);
    isThreadsPublisherConfiguredMock.mockReturnValue(false);
    isSocialPublishingEnabledMock.mockReturnValue(false);
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    getSocialProviderReadiness();

    expect(fetchSpy).not.toHaveBeenCalled();
    expect(isXPublisherConfiguredMock).toHaveBeenCalled();
    expect(isThreadsPublisherConfiguredMock).toHaveBeenCalled();
    expect(isSocialPublishingEnabledMock).toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});

describe("getSocialProviderReadiness — reflects today's real state (unconfigured, disabled)", () => {
  it("reports both platforms as not configured, not ready, with publishing disabled", () => {
    isXPublisherConfiguredMock.mockReturnValue(false);
    isThreadsPublisherConfiguredMock.mockReturnValue(false);
    isSocialPublishingEnabledMock.mockReturnValue(false);

    const readiness = getSocialProviderReadiness();

    expect(readiness).toEqual([
      { platform: "x", configured: false, publishingEnabled: false, ready: false },
      { platform: "threads", configured: false, publishingEnabled: false, ready: false },
    ]);
  });
});

describe("getSocialProviderReadiness — configured but publishing disabled is NOT ready", () => {
  it("keeps ready:false for a configured platform when the global switch is off", () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    isThreadsPublisherConfiguredMock.mockReturnValue(true);
    isSocialPublishingEnabledMock.mockReturnValue(false);

    const readiness = getSocialProviderReadiness();

    for (const entry of readiness) {
      expect(entry.configured).toBe(true);
      expect(entry.ready).toBe(false);
    }
  });
});

describe("getSocialProviderReadiness — publishing enabled but not configured is NOT ready", () => {
  it("keeps ready:false for an unconfigured platform even when the global switch is on", () => {
    isXPublisherConfiguredMock.mockReturnValue(false);
    isThreadsPublisherConfiguredMock.mockReturnValue(false);
    isSocialPublishingEnabledMock.mockReturnValue(true);

    const readiness = getSocialProviderReadiness();

    for (const entry of readiness) {
      expect(entry.configured).toBe(false);
      expect(entry.ready).toBe(false);
    }
  });
});

describe("getSocialProviderReadiness — ready only when both gates pass", () => {
  it("reports ready:true only for a platform that is both configured and globally enabled", () => {
    isXPublisherConfiguredMock.mockReturnValue(true);
    isThreadsPublisherConfiguredMock.mockReturnValue(false);
    isSocialPublishingEnabledMock.mockReturnValue(true);

    const readiness = getSocialProviderReadiness();
    const x = readiness.find((entry) => entry.platform === "x");
    const threads = readiness.find((entry) => entry.platform === "threads");

    expect(x).toEqual({ platform: "x", configured: true, publishingEnabled: true, ready: true });
    expect(threads).toEqual({ platform: "threads", configured: false, publishingEnabled: true, ready: false });
  });
});
