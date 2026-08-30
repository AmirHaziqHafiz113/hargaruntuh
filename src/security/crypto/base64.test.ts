import { describe, expect, it } from "vitest";

import { base64ToBytes, base64UrlToBytes, bytesToBase64, bytesToBase64Url } from "./base64";

describe("base64 round trip", () => {
  it("round-trips arbitrary bytes", () => {
    const bytes = new Uint8Array([0, 1, 2, 255, 254, 128, 127, 16, 32]);

    expect(base64ToBytes(bytesToBase64(bytes))).toEqual(bytes);
  });

  it("round-trips empty input", () => {
    expect(base64ToBytes(bytesToBase64(new Uint8Array()))).toEqual(new Uint8Array());
  });

  it("returns null for invalid base64 rather than throwing", () => {
    expect(base64ToBytes("not valid base64 !!! ###")).toBeNull();
  });
});

describe("base64url round trip", () => {
  it("round-trips arbitrary bytes without padding characters", () => {
    const bytes = new Uint8Array(32);

    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = i * 7;
    }

    const encoded = bytesToBase64Url(bytes);

    expect(encoded).not.toContain("=");
    expect(encoded).not.toContain("+");
    expect(encoded).not.toContain("/");
    expect(base64UrlToBytes(encoded)).toEqual(bytes);
  });

  it("round-trips a length that requires padding internally", () => {
    const bytes = new Uint8Array([1, 2, 3]);

    expect(base64UrlToBytes(bytesToBase64Url(bytes))).toEqual(bytes);
  });

  it("returns null for invalid base64url input rather than throwing", () => {
    expect(base64UrlToBytes("%%%not-base64url%%%")).toBeNull();
  });
});
