import { describe, expect, it } from "vitest";

import { isValidUuid, MAX_CAPTION_LENGTH, validateCaptionEdit } from "./validation";

describe("isValidUuid", () => {
  it("accepts a well-formed UUID", () => {
    expect(isValidUuid("123e4567-e89b-12d3-a456-426614174000")).toBe(true);
  });

  it("rejects a non-UUID string", () => {
    expect(isValidUuid("not-a-uuid")).toBe(false);
  });
});

describe("validateCaptionEdit — caption editing validation", () => {
  it("trims surrounding whitespace", () => {
    const result = validateCaptionEdit("  Hello world  ");

    expect(result).toEqual({ ok: true, caption: "Hello world" });
  });

  it("rejects an empty caption", () => {
    expect(validateCaptionEdit("").ok).toBe(false);
  });

  it("rejects a caption that is only whitespace", () => {
    expect(validateCaptionEdit("   \n\t  ").ok).toBe(false);
  });

  it("accepts a caption exactly at the maximum length", () => {
    const caption = "a".repeat(MAX_CAPTION_LENGTH);

    expect(validateCaptionEdit(caption)).toEqual({ ok: true, caption });
  });

  it("rejects a caption over the maximum length", () => {
    const result = validateCaptionEdit("a".repeat(MAX_CAPTION_LENGTH + 1));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/2200/);
    }
  });
});
