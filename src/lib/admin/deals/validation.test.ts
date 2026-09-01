import { describe, expect, it } from "vitest";

import { canVerifyWebsiteDealCandidate } from "./validation";

describe("canVerifyWebsiteDealCandidate (task item 10/14 — Verify Deal only for a website candidate)", () => {
  it("allows verification for a website-sourced candidate deal", () => {
    expect(canVerifyWebsiteDealCandidate("candidate", true)).toBe(true);
  });

  it("disallows verification for an active deal, even if website-sourced", () => {
    expect(canVerifyWebsiteDealCandidate("active", true)).toBe(false);
  });

  it("disallows verification for a trusted-marketplace candidate", () => {
    expect(canVerifyWebsiteDealCandidate("candidate", false)).toBe(false);
  });

  it("disallows verification for expired/rejected/hidden deals regardless of source", () => {
    expect(canVerifyWebsiteDealCandidate("expired", true)).toBe(false);
    expect(canVerifyWebsiteDealCandidate("rejected", true)).toBe(false);
    expect(canVerifyWebsiteDealCandidate("hidden", true)).toBe(false);
  });
});
