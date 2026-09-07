// @vitest-environment jsdom
//
// checkShopeeExtensionReady genuinely needs `window` (postMessage /
// addEventListener) — this project's src/** suite is Node-only by default
// (see vitest.config.mts's own doc), opted into jsdom per-file here, same
// precedent as tools/shopee-capture-extension/src/capture-session.test.js.

import { describe, expect, it } from "vitest";

import { checkShopeeExtensionReady, isReadyPongMessage, RESULT_TIMEOUT_MS } from "./useShopeeCapture";

/**
 * The extension's own authoritative capture deadline
 * (CAPTURE_OPERATION_TIMEOUT_MS, tools/shopee-capture-extension/src/capture-session.js).
 * The two constants live in separate projects with no shared import
 * possible — this hardcoded mirror plus this test is what keeps them in
 * sync, per RESULT_TIMEOUT_MS's own doc comment.
 */
const EXTENSION_CAPTURE_OPERATION_TIMEOUT_MS = 45_000;

describe("RESULT_TIMEOUT_MS — task Part 7 (\"do not have competing timers\")", () => {
  it("H: the admin backstop is strictly larger than the extension's own authoritative deadline", () => {
    expect(RESULT_TIMEOUT_MS).toBeGreaterThan(EXTENSION_CAPTURE_OPERATION_TIMEOUT_MS);
  });

  it("H: leaves a real margin (not just 1ms) so message-passing/relay overhead can never make the admin fire first", () => {
    const marginMs = RESULT_TIMEOUT_MS - EXTENSION_CAPTURE_OPERATION_TIMEOUT_MS;

    expect(marginMs).toBeGreaterThanOrEqual(5_000);
  });
});

describe("isReadyPongMessage — extension handshake matching logic (task section 2)", () => {
  it("A: a genuine PONG for the matching pingId is recognised", () => {
    const data = { source: "cheapskit-extension", type: "CHEAPSKIT_SHOPEE_PONG", pingId: "abc-123" };

    expect(isReadyPongMessage(data, "abc-123")).toBe(true);
  });

  it("rejects a PONG for a different (stale) pingId", () => {
    const data = { source: "cheapskit-extension", type: "CHEAPSKIT_SHOPEE_PONG", pingId: "some-other-ping" };

    expect(isReadyPongMessage(data, "abc-123")).toBe(false);
  });

  it("rejects a message of the wrong type", () => {
    const data = { source: "cheapskit-extension", type: "CHEAPSKIT_SHOPEE_CAPTURE_RESULT", pingId: "abc-123" };

    expect(isReadyPongMessage(data, "abc-123")).toBe(false);
  });

  it("rejects a message not from the extension (wrong source)", () => {
    const data = { source: "cheapskit-admin", type: "CHEAPSKIT_SHOPEE_PONG", pingId: "abc-123" };

    expect(isReadyPongMessage(data, "abc-123")).toBe(false);
  });

  it("never throws on malformed/absent data", () => {
    expect(isReadyPongMessage(null, "abc-123")).toBe(false);
    expect(isReadyPongMessage(undefined, "abc-123")).toBe(false);
    expect(isReadyPongMessage("not an object", "abc-123")).toBe(false);
  });
});

describe("checkShopeeExtensionReady — timeout path (task section 2/13 B)", () => {
  it("B: resolves NOT_CONNECTED (false) when nothing responds — never hangs forever", async () => {
    const ready = await checkShopeeExtensionReady();

    expect(ready).toBe(false);
  }, 3000);
});
