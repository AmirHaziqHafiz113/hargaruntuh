import { describe, expect, it } from "vitest";

import { RESULT_TIMEOUT_MS } from "./useShopeeCapture";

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
