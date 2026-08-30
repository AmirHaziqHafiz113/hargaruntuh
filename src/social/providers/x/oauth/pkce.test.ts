import { describe, expect, it } from "vitest";

import { deriveCodeChallengeS256, generateCodeVerifier, generateState } from "./pkce";

const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

describe("generateCodeVerifier", () => {
  it("produces a base64url string within RFC 7636's 43-128 char range", () => {
    const verifier = generateCodeVerifier();

    expect(verifier.length).toBeGreaterThanOrEqual(43);
    expect(verifier.length).toBeLessThanOrEqual(128);
    expect(verifier).toMatch(BASE64URL_PATTERN);
  });

  it("produces a different value on every call (entropy)", () => {
    const values = new Set(Array.from({ length: 20 }, () => generateCodeVerifier()));

    expect(values.size).toBe(20);
  });
});

describe("generateState", () => {
  it("produces a base64url string", () => {
    expect(generateState()).toMatch(BASE64URL_PATTERN);
  });

  it("produces a different value on every call (entropy)", () => {
    const values = new Set(Array.from({ length: 20 }, () => generateState()));

    expect(values.size).toBe(20);
  });

  it("stays comfortably within X's documented 500-character state limit", () => {
    expect(generateState().length).toBeLessThan(500);
  });
});

describe("deriveCodeChallengeS256", () => {
  it("is deterministic for the same verifier", async () => {
    const verifier = generateCodeVerifier();

    const first = await deriveCodeChallengeS256(verifier);
    const second = await deriveCodeChallengeS256(verifier);

    expect(first).toBe(second);
  });

  it("produces a base64url string with no padding", async () => {
    const challenge = await deriveCodeChallengeS256(generateCodeVerifier());

    expect(challenge).toMatch(BASE64URL_PATTERN);
  });

  it("differs for different verifiers", async () => {
    const a = await deriveCodeChallengeS256(generateCodeVerifier());
    const b = await deriveCodeChallengeS256(generateCodeVerifier());

    expect(a).not.toBe(b);
  });

  it("matches the known RFC 7636 appendix B test vector", async () => {
    // RFC 7636 Appendix B: verifier "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
    // has the documented S256 challenge "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM".
    const challenge = await deriveCodeChallengeS256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");

    expect(challenge).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  });
});
