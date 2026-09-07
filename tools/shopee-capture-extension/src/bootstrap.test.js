import { describe, expect, it, vi } from "vitest";

import { findActiveSessionWithRetry, startCaptureLoop } from "./bootstrap";

describe("findActiveSessionWithRetry", () => {
  it("D: returns the session as soon as CAPTURE_QUERY reports active, reaching the capture-session logic", async () => {
    const sendMessage = vi
      .fn()
      .mockResolvedValueOnce({ active: false })
      .mockResolvedValueOnce({ active: true, captureId: "cap1", shopId: "123", itemId: "456", createdAt: 1000 });

    const result = await findActiveSessionWithRetry({ sendMessage, sleep: vi.fn().mockResolvedValue(undefined) });

    expect(result).toEqual({ captureId: "cap1", shopId: "123", itemId: "456", createdAt: 1000, queueItemId: null });
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenCalledWith({ type: "CAPTURE_QUERY" });
  });

  it("passes queueItemId through when background.js's response includes one (cross-item transition diagnostics)", async () => {
    const sendMessage = vi.fn().mockResolvedValueOnce({ active: true, captureId: "cap1", shopId: "123", itemId: "456", createdAt: 1000, queueItemId: "queue-item-2" });

    const result = await findActiveSessionWithRetry({ sendMessage, sleep: vi.fn().mockResolvedValue(undefined) });

    expect(result.queueItemId).toBe("queue-item-2");
  });

  it("E: returns null (do nothing further) when there is no active session after exhausting retries", async () => {
    const sendMessage = vi.fn().mockResolvedValue({ active: false });
    const sleep = vi.fn().mockResolvedValue(undefined);

    const result = await findActiveSessionWithRetry({ sendMessage, attempts: 3, sleep });

    expect(result).toBeNull();
    expect(sendMessage).toHaveBeenCalledTimes(3);
    // Never sleeps after the LAST attempt — no pointless extra wait once giving up.
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("returns null when sendMessage itself yields no response at all (e.g. chrome.runtime.lastError)", async () => {
    const sendMessage = vi.fn().mockResolvedValue(null);

    const result = await findActiveSessionWithRetry({ sendMessage, attempts: 2, sleep: vi.fn().mockResolvedValue(undefined) });

    expect(result).toBeNull();
  });
});

describe("startCaptureLoop", () => {
  const SESSION = { captureId: "cap1", shopId: "123", itemId: "456", createdAt: 1_000_000 };

  it("computes elapsedMs from session.createdAt (survives across a fresh script instance after a redirect), not from a local loop-start time", () => {
    const decide = vi.fn().mockReturnValue({ status: "pending" });
    const now = vi.fn().mockReturnValue(1_000_000 + 8_000);

    startCaptureLoop({ session: SESSION, decide, now, setIntervalFn: vi.fn().mockReturnValue(1), clearIntervalFn: vi.fn(), onTerminal: vi.fn() });

    // Even on this FRESH instance's very first tick, elapsed reflects the
    // full 8s already spent across earlier redirect hops — never 0.
    expect(decide).toHaveBeenCalledWith(8_000);
  });

  it("polls on an interval until a non-pending decision, then stops and reports exactly once", () => {
    let tick;
    const setIntervalFn = vi.fn((fn) => {
      tick = fn;

      return 42;
    });
    const clearIntervalFn = vi.fn();
    const onTerminal = vi.fn();
    const decide = vi
      .fn()
      .mockReturnValueOnce({ status: "pending" })
      .mockReturnValueOnce({ status: "pending" })
      .mockReturnValueOnce({ status: "ok", facts: { title: "Product" } });

    startCaptureLoop({ session: SESSION, decide, now: () => 1_000_000, setIntervalFn, clearIntervalFn, onTerminal });

    // First call already happened (the immediate tick()) — fire the interval twice more.
    tick();
    tick();

    expect(clearIntervalFn).toHaveBeenCalledWith(42);
    expect(onTerminal).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith({ status: "ok", facts: { title: "Product" } });

    // A further tick after termination must never call decide again.
    decide.mockClear();
    tick();
    expect(decide).not.toHaveBeenCalled();
  });

  it("stop() cancels the interval and prevents any further reporting", () => {
    const setIntervalFn = vi.fn().mockReturnValue(7);
    const clearIntervalFn = vi.fn();
    const onTerminal = vi.fn();
    const decide = vi.fn().mockReturnValue({ status: "pending" });

    const stop = startCaptureLoop({ session: SESSION, decide, now: () => 1_000_000, setIntervalFn, clearIntervalFn, onTerminal });

    stop();

    expect(clearIntervalFn).toHaveBeenCalledWith(7);
    expect(onTerminal).not.toHaveBeenCalled();
  });
});
