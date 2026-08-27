import { describe, expect, it, vi } from "vitest";

vi.mock("./cloudflare-scheduled-handler", () => ({
  handleCloudflareScheduledEvent: vi.fn(),
}));

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";
import { runScheduledTick } from "./run-scheduled-tick";

describe("runScheduledTick", () => {
  it("delegates to handleCloudflareScheduledEvent and resolves when it succeeds", async () => {
    vi.mocked(handleCloudflareScheduledEvent).mockResolvedValueOnce(undefined);

    await expect(runScheduledTick()).resolves.toBeUndefined();
    expect(handleCloudflareScheduledEvent).toHaveBeenCalledTimes(1);
  });

  it("logs a safe message (no raw error object) and rethrows when the handler throws unexpectedly", async () => {
    const error = new Error("boom: contains SUPABASE_SECRET_KEY=super-secret");
    vi.mocked(handleCloudflareScheduledEvent).mockRejectedValueOnce(error);
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(runScheduledTick()).rejects.toBe(error);
    expect(consoleErrorSpy).toHaveBeenCalledTimes(1);

    const loggedArgs = consoleErrorSpy.mock.calls[0];

    expect(loggedArgs[0]).toBe("[scheduler] Cheapskit scheduled trigger failed unexpectedly:");
    expect(loggedArgs[1]).toBe(error.message);
    expect(loggedArgs).not.toContain(error);

    consoleErrorSpy.mockRestore();
  });

  it("rethrows a non-Error thrown value and stringifies it safely in the log", async () => {
    vi.mocked(handleCloudflareScheduledEvent).mockRejectedValueOnce("plain string failure");
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(runScheduledTick()).rejects.toBe("plain string failure");
    expect(consoleErrorSpy).toHaveBeenCalledWith(
      "[scheduler] Cheapskit scheduled trigger failed unexpectedly:",
      "plain string failure"
    );

    consoleErrorSpy.mockRestore();
  });
});
