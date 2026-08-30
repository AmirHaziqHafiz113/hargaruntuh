import { describe, expect, it } from "vitest";

import { decryptToken, encryptToken } from "./token-cipher";

function validKeyBase64(fillByte = 7): string {
  const bytes = new Uint8Array(32).fill(fillByte);
  let binary = "";

  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }

  return btoa(binary);
}

const ENV = { SOCIAL_TOKEN_ENCRYPTION_KEY: validKeyBase64() };

describe("encryptToken/decryptToken — round trip", () => {
  it("decrypts back to the original plaintext", async () => {
    const ciphertext = await encryptToken("a-secret-access-token-value", ENV);

    expect(ciphertext).not.toBeNull();
    await expect(decryptToken(ciphertext as string, ENV)).resolves.toBe("a-secret-access-token-value");
  });

  it("round-trips an empty string", async () => {
    const ciphertext = await encryptToken("", ENV);

    await expect(decryptToken(ciphertext as string, ENV)).resolves.toBe("");
  });

  it("round-trips unicode content", async () => {
    const ciphertext = await encryptToken("token-with-emoji-🔒-and-unicode-é", ENV);

    await expect(decryptToken(ciphertext as string, ENV)).resolves.toBe("token-with-emoji-🔒-and-unicode-é");
  });
});

describe("encryptToken — random IV per call", () => {
  it("produces different ciphertext for the same plaintext across two calls", async () => {
    const first = await encryptToken("same-plaintext", ENV);
    const second = await encryptToken("same-plaintext", ENV);

    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    expect(first).not.toBe(second);
  });

  it("produces a versioned three-part envelope", async () => {
    const ciphertext = await encryptToken("value", ENV);

    expect(ciphertext).not.toBeNull();
    expect((ciphertext as string).split(":")).toHaveLength(3);
    expect((ciphertext as string).startsWith("v1:")).toBe(true);
  });
});

describe("encryptToken/decryptToken — encryption not configured", () => {
  it("encryptToken returns null when the key is unset", async () => {
    await expect(encryptToken("value", {})).resolves.toBeNull();
  });

  it("decryptToken returns null when the key is unset", async () => {
    const ciphertext = await encryptToken("value", ENV);

    await expect(decryptToken(ciphertext as string, {})).resolves.toBeNull();
  });
});

describe("decryptToken — tamper rejection", () => {
  it("rejects a ciphertext with a flipped byte (authentication failure)", async () => {
    const ciphertext = await encryptToken("sensitive-value", ENV);
    const [version, iv, body] = (ciphertext as string).split(":");
    // Flip a character in the MIDDLE of the body, not the last one — the
    // very last base64url character can sometimes encode only padding
    // bits (discarded on decode), which would make this test
    // non-deterministic depending on plaintext length.
    const mid = Math.floor(body.length / 2);
    const tamperedBody = body.slice(0, mid) + (body[mid] === "A" ? "B" : "A") + body.slice(mid + 1);

    await expect(decryptToken(`${version}:${iv}:${tamperedBody}`, ENV)).resolves.toBeNull();
  });

  it("rejects a tampered IV", async () => {
    const ciphertext = await encryptToken("sensitive-value", ENV);
    const [version, iv, body] = (ciphertext as string).split(":");
    const mid = Math.floor(iv.length / 2);
    const tamperedIv = iv.slice(0, mid) + (iv[mid] === "A" ? "B" : "A") + iv.slice(mid + 1);

    await expect(decryptToken(`${version}:${tamperedIv}:${body}`, ENV)).resolves.toBeNull();
  });
});

describe("decryptToken — wrong key rejection", () => {
  it("rejects a value encrypted with a different key", async () => {
    const ciphertext = await encryptToken("value", { SOCIAL_TOKEN_ENCRYPTION_KEY: validKeyBase64(1) });

    await expect(decryptToken(ciphertext as string, { SOCIAL_TOKEN_ENCRYPTION_KEY: validKeyBase64(2) })).resolves.toBeNull();
  });
});

describe("decryptToken — malformed ciphertext", () => {
  it("rejects a completely unstructured string", async () => {
    await expect(decryptToken("not-an-envelope-at-all", ENV)).resolves.toBeNull();
  });

  it("rejects an unknown envelope version", async () => {
    const ciphertext = await encryptToken("value", ENV);
    const [, iv, body] = (ciphertext as string).split(":");

    await expect(decryptToken(`v2:${iv}:${body}`, ENV)).resolves.toBeNull();
  });

  it("rejects a wrong number of segments", async () => {
    await expect(decryptToken("v1:onlyonepart", ENV)).resolves.toBeNull();
  });

  it("rejects non-base64url IV/ciphertext segments", async () => {
    await expect(decryptToken("v1:%%%:%%%", ENV)).resolves.toBeNull();
  });

  it("rejects an IV of the wrong length", async () => {
    const ciphertext = await encryptToken("value", ENV);
    const [, , body] = (ciphertext as string).split(":");

    await expect(decryptToken(`v1:AAAA:${body}`, ENV)).resolves.toBeNull();
  });
});

describe("token-cipher — the key material is never exposed", () => {
  it("never returns the raw key from encryptToken/decryptToken results", async () => {
    const ciphertext = await encryptToken("value", ENV);

    expect(ciphertext).not.toContain(ENV.SOCIAL_TOKEN_ENCRYPTION_KEY);
  });
});
