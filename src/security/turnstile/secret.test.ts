import { describe, expect, it } from "vitest";

import { getTurnstileSecretKey } from "./secret";

describe("getTurnstileSecretKey", () => {
  it("returns null when unset", () => {
    expect(getTurnstileSecretKey({})).toBeNull();
  });

  it("returns null when blank", () => {
    expect(getTurnstileSecretKey({ TURNSTILE_SECRET_KEY: "   " })).toBeNull();
  });

  it("returns the trimmed secret when present", () => {
    expect(getTurnstileSecretKey({ TURNSTILE_SECRET_KEY: "  0x0000000000000000000000000000000000  " })).toBe(
      "0x0000000000000000000000000000000000"
    );
  });
});
