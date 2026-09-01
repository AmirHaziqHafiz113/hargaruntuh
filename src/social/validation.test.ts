import { describe, expect, it } from "vitest";

import {
  isManualPostPlatform,
  isValidUuid,
  MANUAL_POST_MAX_LENGTH,
  MAX_CAPTION_LENGTH,
  validateCaptionEdit,
  validateManualPostText,
} from "./validation";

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

describe("isManualPostPlatform", () => {
  it("accepts 'x' and 'threads'", () => {
    expect(isManualPostPlatform("x")).toBe(true);
    expect(isManualPostPlatform("threads")).toBe(true);
  });

  it("rejects every other platform, including ones the wider social engine supports", () => {
    expect(isManualPostPlatform("facebook")).toBe(false);
    expect(isManualPostPlatform("instagram")).toBe(false);
    expect(isManualPostPlatform("tiktok")).toBe(false);
    expect(isManualPostPlatform("telegram")).toBe(false);
    expect(isManualPostPlatform("")).toBe(false);
    expect(isManualPostPlatform("X")).toBe(false);
  });
});

describe("validateManualPostText — X (280 chars)", () => {
  it("accepts non-empty text within the limit", () => {
    expect(validateManualPostText("x", "Hello world")).toEqual({ ok: true, text: "Hello world" });
  });

  it("trims surrounding whitespace", () => {
    expect(validateManualPostText("x", "  Hello  ")).toEqual({ ok: true, text: "Hello" });
  });

  it("rejects empty text", () => {
    expect(validateManualPostText("x", "").ok).toBe(false);
  });

  it("rejects whitespace-only text", () => {
    expect(validateManualPostText("x", "   \n\t  ").ok).toBe(false);
  });

  it("accepts text at exactly 280 characters", () => {
    const text = "a".repeat(280);

    expect(validateManualPostText("x", text)).toEqual({ ok: true, text });
  });

  it("rejects text over 280 characters", () => {
    const result = validateManualPostText("x", "a".repeat(281));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/280/);
      expect(result.reason).toMatch(/X/);
    }
  });
});

describe("validateManualPostText — Threads (500 chars)", () => {
  it("accepts text at exactly 500 characters", () => {
    const text = "a".repeat(500);

    expect(validateManualPostText("threads", text)).toEqual({ ok: true, text });
  });

  it("rejects text over 500 characters", () => {
    const result = validateManualPostText("threads", "a".repeat(501));

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toMatch(/500/);
      expect(result.reason).toMatch(/Threads/);
    }
  });

  it("accepts text that would be too long for X but fits Threads", () => {
    const text = "a".repeat(400);

    expect(validateManualPostText("threads", text)).toEqual({ ok: true, text });
    expect(validateManualPostText("x", text).ok).toBe(false);
  });
});

describe("MANUAL_POST_MAX_LENGTH", () => {
  it("is exactly the documented per-platform limits", () => {
    expect(MANUAL_POST_MAX_LENGTH).toEqual({ x: 280, threads: 500 });
  });
});
