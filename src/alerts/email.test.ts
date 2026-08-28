import { describe, expect, it } from "vitest";

import { isValidEmail, maskEmail, normalizeEmail } from "./email";

describe("normalizeEmail", () => {
  it("trims whitespace and lowercases", () => {
    expect(normalizeEmail("  Foo@Example.COM  ")).toBe("foo@example.com");
  });

  it("is idempotent", () => {
    const once = normalizeEmail("Foo@Example.com");

    expect(normalizeEmail(once)).toBe(once);
  });
});

describe("isValidEmail", () => {
  it("accepts a well-formed address", () => {
    expect(isValidEmail("foo@example.com")).toBe(true);
  });

  it("accepts a subdomain address", () => {
    expect(isValidEmail("foo@mail.example.co.uk")).toBe(true);
  });

  it("rejects an empty string", () => {
    expect(isValidEmail("")).toBe(false);
  });

  it("rejects a string with no @", () => {
    expect(isValidEmail("not-an-email")).toBe(false);
  });

  it("rejects a string with no domain dot", () => {
    expect(isValidEmail("foo@localhost")).toBe(false);
  });

  it("rejects a string with internal whitespace", () => {
    expect(isValidEmail("foo bar@example.com")).toBe(false);
  });

  it("rejects an address over the maximum length", () => {
    const localPart = "a".repeat(250);

    expect(isValidEmail(`${localPart}@example.com`)).toBe(false);
  });
});

describe("maskEmail", () => {
  it("keeps the first local-part character and the full domain", () => {
    expect(maskEmail("foo@gmail.com")).toBe("f***@gmail.com");
  });

  it("masks a single-character local part safely", () => {
    expect(maskEmail("f@gmail.com")).toBe("f***@gmail.com");
  });

  it("never throws on malformed input", () => {
    expect(maskEmail("not-an-email")).toBe("***");
    expect(maskEmail("")).toBe("***");
  });
});
